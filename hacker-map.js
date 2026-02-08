/* hacker-map.js
   Neon “city scan” map (Google-maps-ish) for the bottomFiles panel
   Upgrades:
   - District-based oriented grids (city-like structure)
   - Soft block fills (parcels) so it doesn't look like random lines
   - Water mask + shoreline + bridges
   - Road volume (casing + core stroke)
   - Buildings packed into blocks (not only along polylines)
   - Keeps: same theme, camera pan + pause, scan line, blips, labels
*/

(function () {
  const canvas = document.getElementById("cityMap");
  if (!canvas) return;

  const sectorLine = document.getElementById("sectorLine");
  const lockLine = document.getElementById("lockLine");
  const sigLine = document.getElementById("sigLine");

  const ctx = canvas.getContext("2d", { alpha: true });

  // Theme colors (same palette)
  const C = {
    CYAN: "rgba(88,183,255,0.95)",
    CYAN_SOFT: "rgba(88,183,255,0.35)",
    CYAN_FAINT: "rgba(88,183,255,0.12)",

    // roads (core)
    ROAD_MAIN: "rgba(88,183,255,0.24)",
    ROAD_SEC: "rgba(88,183,255,0.16)",
    ROAD_LOCAL: "rgba(88,183,255,0.09)",

    // road casing / depth
    ROAD_CASING: "rgba(0,0,0,0.32)",
    ROAD_CASING_SOFT: "rgba(0,0,0,0.22)",
    ROAD_GLOW_MAIN: "rgba(88,183,255,0.10)",
    ROAD_GLOW_SEC: "rgba(88,183,255,0.06)",

    // blocks + buildings
    BLOCK_FILL: "rgba(88,183,255,0.030)",
    BLOCK_EDGE: "rgba(88,183,255,0.07)",
    BLD_FILL: "rgba(88,183,255,0.045)",
    BLD_HOT: "rgba(88,183,255,0.085)",
    OUTLINE: "rgba(88,183,255,0.16)",

    // water
    WATER_FILL: "rgba(10,20,28,0.75)",
    SHORE: "rgba(88,183,255,0.12)",

    DARK: "rgba(0,0,0,0.55)",
  };

  // World
  const WORLD = {
    w: 5200,
    h: 3400,
    seed: (Math.random() * 1e9) | 0,
    roads: [], // { pts:[{x,y}...], w, type:'main'|'sec'|'local', name? }
    nodes: [], // {x,y}
    buildings: [], // {x,y,w,h,rot,hot,outlineOnly}
    blocks: [], // {x,y,w,h,rot,kind} in world-space (soft parcels)
    blips: [],
    water: {
      // big water blobs (polygons made from noisy circles)
      polys: [], // [ [{x,y}...] , ...]
      bounds: [], // {minx,miny,maxx,maxy} for quick test
    },
    bridges: [], // {x,y,ang,len,w}
  };

  // RNG
  function mulberry32(a) {
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rng = mulberry32(WORLD.seed);
  const r01 = () => rng();
  const r = (a, b) => a + (b - a) * r01();
  const ri = (a, b) => Math.floor(r(a, b + 1));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hypot = (x, y) => Math.sqrt(x * x + y * y);
  const lerp = (a, b, t) => a + (b - a) * t;

  function easeInOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function addNode(x, y) {
    WORLD.nodes.push({ x, y });
  }

  function addRoad(pts, w, type, name) {
    WORLD.roads.push({ pts, w, type, name });
    for (let i = 0; i < pts.length; i += 2) addNode(pts[i].x, pts[i].y);
  }

  function pickRoadName(kind) {
    const a = ["N", "S", "E", "W", "NE", "NW", "SE", "SW"];
    const b = [
      "Orion",
      "Atlas",
      "Nova",
      "Eclipse",
      "Vanta",
      "Cipher",
      "Kilo",
      "Sigma",
      "Axiom",
      "Ghost",
      "Helix",
      "Pulse",
    ];
    const c =
      kind === "HWY"
        ? ["Hwy", "Bypass", "Loop", "Route"]
        : ["Ave", "St", "Blvd", "Rd", "Way"];
    return `${a[ri(0, a.length - 1)]} ${b[ri(0, b.length - 1)]} ${
      c[ri(0, c.length - 1)]
    }`;
  }

  // --- Geometry helpers ---
  function makeSpline(ctrlPts, steps) {
    const pts = [];
    for (let i = 0; i < ctrlPts.length - 1; i++) {
      const p0 = ctrlPts[Math.max(0, i - 1)];
      const p1 = ctrlPts[i];
      const p2 = ctrlPts[i + 1];
      const p3 = ctrlPts[Math.min(ctrlPts.length - 1, i + 2)];

      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const t2 = t * t;
        const t3 = t2 * t;

        const x =
          0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);

        const y =
          0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

        pts.push({ x, y });
      }
    }
    pts.push(ctrlPts[ctrlPts.length - 1]);
    return pts;
  }

  function polyMostlyInside(pts) {
    let inside = 0;
    for (const p of pts) {
      if (
        p.x > -200 &&
        p.y > -200 &&
        p.x < WORLD.w + 200 &&
        p.y < WORLD.h + 200
      )
        inside++;
    }
    return inside / pts.length > 0.8;
  }

  function randomDirFromPolyline(pts, anchor) {
    let best = 1e9,
      bi = 1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = hypot(pts[i].x - anchor.x, pts[i].y - anchor.y);
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    const a = pts[Math.max(0, bi - 1)];
    const b = pts[Math.min(pts.length - 1, bi + 1)];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const l = Math.max(1, hypot(dx, dy));
    dx /= l;
    dy /= l;

    const ang = r(-1.1, 1.1);
    const ca = Math.cos(ang),
      sa = Math.sin(ang);
    return { x: dx * ca - dy * sa, y: dx * sa + dy * ca };
  }

  // --- Water (city has shape) ---
  function makeNoisyBlob(cx, cy, rx, ry, points) {
    const poly = [];
    const wobble = r(0.06, 0.14);
    const wob2 = r(0.02, 0.06);
    const phase = r(0, Math.PI * 2);
    const phase2 = r(0, Math.PI * 2);

    for (let i = 0; i < points; i++) {
      const t = (i / points) * Math.PI * 2;
      const n =
        1 +
        Math.sin(t * 2 + phase) * wobble +
        Math.sin(t * 5 + phase2) * wob2 +
        r(-0.02, 0.02);

      poly.push({
        x: cx + Math.cos(t) * rx * n,
        y: cy + Math.sin(t) * ry * n,
      });
    }
    return poly;
  }

  function polyBounds(poly) {
    let minx = 1e9,
      miny = 1e9,
      maxx = -1e9,
      maxy = -1e9;
    for (const p of poly) {
      if (p.x < minx) minx = p.x;
      if (p.y < miny) miny = p.y;
      if (p.x > maxx) maxx = p.x;
      if (p.y > maxy) maxy = p.y;
    }
    return { minx, miny, maxx, maxy };
  }

  function pointInPoly(pt, poly) {
    // ray cast
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x,
        yi = poly[i].y;
      const xj = poly[j].x,
        yj = poly[j].y;

      const intersect =
        yi > pt.y !== yj > pt.y &&
        pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function isWater(x, y) {
    // cheap bounds first
    for (let k = 0; k < WORLD.water.polys.length; k++) {
      const b = WORLD.water.bounds[k];
      if (x < b.minx || y < b.miny || x > b.maxx || y > b.maxy) continue;
      if (pointInPoly({ x, y }, WORLD.water.polys[k])) return true;
    }
    return false;
  }

  // ---- Distances to main roads (for hierarchy) ----
  function pointDistToMain(p) {
    let best = 1e9;
    for (const road of WORLD.roads) {
      if (road.type !== "main") continue;
      const step = 10;
      for (let i = 0; i < road.pts.length; i += step) {
        const q = road.pts[i];
        const d = hypot(p.x - q.x, p.y - q.y) - road.w * 0.5;
        if (d < best) best = d;
      }
    }
    return best;
  }

  function minDistToMain(polyPts) {
    let best = 1e9;
    for (const p of polyPts) {
      best = Math.min(best, pointDistToMain(p));
      if (best < 40) return best;
    }
    return best;
  }

  // ---- City generation ----
  function buildCity() {
    WORLD.roads.length = 0;
    WORLD.nodes.length = 0;
    WORLD.buildings.length = 0;
    WORLD.blocks.length = 0;
    WORLD.water.polys.length = 0;
    WORLD.water.bounds.length = 0;
    WORLD.bridges.length = 0;

    // 0) Water bodies (1–2) to create recognizable geography
    const waterCount = ri(1, 2);
    for (let i = 0; i < waterCount; i++) {
      const cx = r(0.18, 0.82) * WORLD.w;
      const cy = r(0.18, 0.82) * WORLD.h;

      // bias one blob to edge sometimes (coast/harbor feel)
      const edgeBias = r01() < 0.55;
      const ex = edgeBias
        ? r01() < 0.5
          ? r(0.02, 0.18)
          : r(0.82, 0.98)
        : cx / WORLD.w;
      const ey = edgeBias
        ? r01() < 0.5
          ? r(0.02, 0.2)
          : r(0.8, 0.98)
        : cy / WORLD.h;

      const ccx = edgeBias ? ex * WORLD.w : cx;
      const ccy = edgeBias ? ey * WORLD.h : cy;

      const rx = r(420, 980);
      const ry = r(260, 740);
      const poly = makeNoisyBlob(ccx, ccy, rx, ry, ri(64, 92));
      WORLD.water.polys.push(poly);
      WORLD.water.bounds.push(polyBounds(poly));
    }

    // 1) Major highways (curvy splines across city)
    const majorCount = 3 + ri(0, 1);
    for (let i = 0; i < majorCount; i++) {
      const side = ri(0, 3);
      const start =
        side === 0
          ? { x: -200, y: r(0.1, 0.9) * WORLD.h }
          : side === 1
          ? { x: WORLD.w + 200, y: r(0.1, 0.9) * WORLD.h }
          : side === 2
          ? { x: r(0.1, 0.9) * WORLD.w, y: -200 }
          : { x: r(0.1, 0.9) * WORLD.w, y: WORLD.h + 200 };

      const endSide = (side + ri(1, 3)) % 4;
      const end =
        endSide === 0
          ? { x: -200, y: r(0.1, 0.9) * WORLD.h }
          : endSide === 1
          ? { x: WORLD.w + 200, y: r(0.1, 0.9) * WORLD.h }
          : endSide === 2
          ? { x: r(0.1, 0.9) * WORLD.w, y: -200 }
          : { x: r(0.1, 0.9) * WORLD.w, y: WORLD.h + 200 };

      const mid1 = {
        x: r(0.2, 0.8) * WORLD.w + r(-600, 600),
        y: r(0.2, 0.8) * WORLD.h + r(-420, 420),
      };
      const mid2 = {
        x: r(0.2, 0.8) * WORLD.w + r(-600, 600),
        y: r(0.2, 0.8) * WORLD.h + r(-420, 420),
      };

      const pts = makeSpline([start, mid1, mid2, end], 70);

      // keep highways mostly out of water (unless we bridge)
      addRoad(pts, r(28, 42), "main", pickRoadName("HWY"));
    }

    // 2) Secondary arterials (branch off major roads)
    const secCount = 14 + ri(0, 8);
    for (let i = 0; i < secCount; i++) {
      const baseRoad = WORLD.roads[ri(0, WORLD.roads.length - 1)];
      const anchor = baseRoad.pts[ri(10, baseRoad.pts.length - 11)];
      const dir = randomDirFromPolyline(baseRoad.pts, anchor);
      const len = r(520, 1400);
      const bend = r(-0.7, 0.7);

      const p1 = {
        x: anchor.x + dir.x * len * 0.35 + dir.y * bend * 220,
        y: anchor.y + dir.y * len * 0.35 - dir.x * bend * 220,
      };
      const p2 = {
        x: anchor.x + dir.x * len * 0.75 - dir.y * bend * 280,
        y: anchor.y + dir.y * len * 0.75 + dir.x * bend * 280,
      };
      const end = { x: anchor.x + dir.x * len, y: anchor.y + dir.y * len };

      const pts = makeSpline([anchor, p1, p2, end], 42);
      if (!polyMostlyInside(pts)) continue;

      addRoad(pts, r(14, 22), "sec", pickRoadName("AVE"));
    }

    // 3) District grids (THIS is the big "city" fix)
    // Create several oriented grids around district centers.
    const districtCount = 4 + ri(0, 2);
    const districts = [];
    for (let i = 0; i < districtCount; i++) {
      const cx = r(0.18, 0.82) * WORLD.w;
      const cy = r(0.18, 0.82) * WORLD.h;

      // avoid putting district center deep in water
      if (isWater(cx, cy) && r01() < 0.85) continue;

      districts.push({
        cx,
        cy,
        ang: r(-0.9, 0.9),
        cell: r(88, 140),
        radius: r(850, 1400),
        jitter: r(6, 14),
        skip: r(0.14, 0.22),
      });
    }

    for (const d of districts) {
      buildDistrictGrid(d);
    }

    // 4) Blocks (soft parcel fills) from district cells
    // We record block rectangles as we build grids; then later we fill & edge them.
    // (Already created inside buildDistrictGrid)

    // 5) Bridges: detect main roads that cross water and add bridge markers
    makeBridges();

    // 6) Buildings packed inside blocks (feels like a city)
    buildBuildingsFromBlocks();

    // 7) Initial blips
    WORLD.blips.length = 0;
    for (let i = 0; i < 70; i++) spawnBlip(true);
  }

  function buildDistrictGrid(d) {
    const ca = Math.cos(d.ang);
    const sa = Math.sin(d.ang);

    function toWorld(ix, iy) {
      // oriented grid point to world
      const x = d.cx + ix * d.cell * ca - iy * d.cell * sa;
      const y = d.cy + ix * d.cell * sa + iy * d.cell * ca;
      return { x, y };
    }

    const steps = Math.floor(d.radius / d.cell);
    for (let gy = -steps; gy <= steps; gy++) {
      for (let gx = -steps; gx <= steps; gx++) {
        // circle-ish boundary
        const dx = gx * d.cell;
        const dy = gy * d.cell;
        if (dx * dx + dy * dy > d.radius * d.radius) continue;

        // organic skipping
        if (r01() < d.skip) continue;

        const p = toWorld(gx, gy);
        if (p.x < 60 || p.y < 60 || p.x > WORLD.w - 60 || p.y > WORLD.h - 60)
          continue;

        // avoid deep water grid
        if (isWater(p.x, p.y) && r01() < 0.92) continue;

        // segment length is one cell (grid-like)
        // horizontal
        if (r01() > 0.18) {
          const p2 = toWorld(gx + 1, gy);
          if (
            p2.x > 60 &&
            p2.y > 60 &&
            p2.x < WORLD.w - 60 &&
            p2.y < WORLD.h - 60
          ) {
            if (!isWaterMid(p, p2)) {
              const mid = {
                x: (p.x + p2.x) * 0.5 + r(-d.jitter, d.jitter),
                y: (p.y + p2.y) * 0.5 + r(-d.jitter, d.jitter),
              };
              const pts = makeSpline([p, mid, p2], 14);
              if (minDistToMain(pts) < 52) {
                // keep highways dominant
              } else {
                addRoad(pts, r(6, 10), "local");
              }
            }
          }
        }

        // vertical
        if (r01() > 0.18) {
          const p2 = toWorld(gx, gy + 1);
          if (
            p2.x > 60 &&
            p2.y > 60 &&
            p2.x < WORLD.w - 60 &&
            p2.y < WORLD.h - 60
          ) {
            if (!isWaterMid(p, p2)) {
              const mid = {
                x: (p.x + p2.x) * 0.5 + r(-d.jitter, d.jitter),
                y: (p.y + p2.y) * 0.5 + r(-d.jitter, d.jitter),
              };
              const pts = makeSpline([p, mid, p2], 14);
              if (minDistToMain(pts) < 52) {
              } else {
                addRoad(pts, r(6, 10), "local");
              }
            }
          }
        }

        // record a "block cell" (parcel) around this grid point (filled later)
        // Blocks should appear between roads → we fake it by drawing rotated rectangles.
        if (r01() > 0.35) {
          const bw = d.cell * r(0.62, 0.94);
          const bh = d.cell * r(0.62, 0.94);
          const rot = d.ang + r(-0.08, 0.08);

          // keep blocks away from main roads and out of water
          if (pointDistToMain(p) < 64) continue;
          if (isWater(p.x, p.y)) continue;

          WORLD.blocks.push({
            x: p.x + r(-8, 8),
            y: p.y + r(-8, 8),
            w: bw,
            h: bh,
            rot,
            kind: r01() < 0.12 ? "park" : "block",
          });
        }
      }
    }
  }

  function isWaterMid(a, b) {
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    return isWater(mx, my);
  }

  function makeBridges() {
    // sample main roads; if consecutive samples cross water → bridge
    for (const road of WORLD.roads) {
      if (road.type !== "main") continue;

      const step = 6;
      for (let i = step; i < road.pts.length; i += step) {
        const p0 = road.pts[i - step];
        const p1 = road.pts[i];
        const w0 = isWater(p0.x, p0.y);
        const w1 = isWater(p1.x, p1.y);
        if (w0 !== w1) {
          // likely crossing shoreline; create a bridge marker near midpoint
          const mx = (p0.x + p1.x) * 0.5;
          const my = (p0.y + p1.y) * 0.5;
          const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          if (mx < 0 || my < 0 || mx > WORLD.w || my > WORLD.h) continue;

          // avoid duplicates
          let ok = true;
          for (const br of WORLD.bridges) {
            if (hypot(br.x - mx, br.y - my) < 220) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;

          WORLD.bridges.push({
            x: mx,
            y: my,
            ang,
            len: r(110, 220),
            w: road.w * r(0.42, 0.58),
          });
        }
      }
    }
  }

  function buildBuildingsFromBlocks() {
    // pack smaller buildings inside each block rectangle
    for (const blk of WORLD.blocks) {
      if (blk.kind === "park") continue;
      if (r01() < 0.08) continue;

      const ca = Math.cos(blk.rot);
      const sa = Math.sin(blk.rot);

      const margin = r(10, 18);
      const innerW = Math.max(0, blk.w - margin * 2);
      const innerH = Math.max(0, blk.h - margin * 2);
      if (innerW < 36 || innerH < 36) continue;

      // decide density
      const cols = ri(1, innerW > 120 ? 3 : 2);
      const rows = ri(1, innerH > 120 ? 3 : 2);

      const cellW = innerW / cols;
      const cellH = innerH / rows;

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          if (r01() < 0.22) continue;

          const bw = cellW * r(0.42, 0.85);
          const bh = cellH * r(0.42, 0.85);

          const lx =
            -innerW * 0.5 + cellW * (x + 0.5) + r(-cellW * 0.12, cellW * 0.12);
          const ly =
            -innerH * 0.5 + cellH * (y + 0.5) + r(-cellH * 0.12, cellH * 0.12);

          // local -> world
          const wx = blk.x + lx * ca - ly * sa;
          const wy = blk.y + lx * sa + ly * ca;

          if (wx < 40 || wy < 40 || wx > WORLD.w - 40 || wy > WORLD.h - 40)
            continue;
          if (isWater(wx, wy)) continue;
          if (pointDistToMain({ x: wx, y: wy }) < 56) continue;

          WORLD.buildings.push({
            x: wx,
            y: wy,
            w: bw,
            h: bh,
            rot: blk.rot + r(-0.1, 0.1),
            hot: r01() < 0.06,
            outlineOnly: r01() < 0.18,
          });
        }
      }
    }

    // sprinkle a few standalone buildings near secondary roads (keeps your original vibe)
    const extra = 320;
    for (let i = 0; i < extra; i++) {
      const road = WORLD.roads[ri(0, WORLD.roads.length - 1)];
      if (!road || road.type === "main") continue;

      const idx = ri(1, road.pts.length - 2);
      const a = road.pts[idx - 1];
      const b = road.pts[idx + 1];

      const tx = b.x - a.x;
      const ty = b.y - a.y;
      const tl = Math.max(1, hypot(tx, ty));
      const nx = -ty / tl;
      const ny = tx / tl;

      const p = road.pts[idx];

      const side = r01() < 0.5 ? -1 : 1;
      const off =
        (road.type === "local" ? r(14, 32) : r(18, 54)) + road.w * 0.55;
      const bx = p.x + nx * off * side;
      const by = p.y + ny * off * side;

      if (bx < 40 || by < 40 || bx > WORLD.w - 40 || by > WORLD.h - 40)
        continue;
      if (isWater(bx, by)) continue;
      if (pointDistToMain({ x: bx, y: by }) < 48) continue;

      const bw = road.type === "local" ? r(16, 44) : r(22, 70);
      const bh = road.type === "local" ? r(14, 40) : r(20, 62);
      const rot = Math.atan2(ty, tx) + Math.PI / 2 + r(-0.12, 0.12);

      WORLD.buildings.push({
        x: bx,
        y: by,
        w: bw,
        h: bh,
        rot,
        hot: r01() < 0.07,
        outlineOnly: r01() < 0.22,
      });
    }
  }

  // ---- Blips ----
  function spawnBlip(initial = false) {
    const n = WORLD.nodes[ri(0, WORLD.nodes.length - 1)];
    if (!n) return;

    // avoid water blips (reads weird)
    if (isWater(n.x, n.y) && r01() < 0.85) return;

    WORLD.blips.push({
      x: n.x + r(-30, 30),
      y: n.y + r(-30, 30),
      t0: performance.now() + (initial ? r(0, 1500) : 0),
      life: r(900, 2200),
      ring: r01() < 0.55,
      strength: r(0.35, 1.0),
    });
    if (WORLD.blips.length > 140) WORLD.blips.shift();
  }

  // ---- Camera ----
  const cam = {
    x: WORLD.w * 0.5,
    y: WORLD.h * 0.5,
    zoom: 1.0,
    tx: WORLD.w * 0.5,
    ty: WORLD.h * 0.5,
    tz: 1.0,
    moving: true,
    moveStart: performance.now(),
    moveDur: 1600,
    pauseDur: 1000,
    stateAt: performance.now(),
  };

  function pickNewTarget() {
    const n = WORLD.nodes[ri(0, WORLD.nodes.length - 1)];
    if (!n) return;

    cam.tx = clamp(n.x + r(-260, 260), 0, WORLD.w);
    cam.ty = clamp(n.y + r(-200, 200), 0, WORLD.h);
    cam.tz = r(0.95, 1.75);

    cam.moving = true;
    cam.moveStart = performance.now();
    cam.moveDur = r(1300, 2300);
    cam.stateAt = cam.moveStart;

    if (sectorLine)
      sectorLine.textContent = `${String.fromCharCode(65 + ri(0, 5))}-${ri(
        10,
        29
      )}`;
    if (lockLine) lockLine.textContent = "ACQUIRING…";
    if (sigLine) sigLine.textContent = `${ri(12, 98)}.${ri(0, 9)} dB`;
  }

  function updateCamera(now) {
    if (cam.moving) {
      const t = Math.min(1, (now - cam.moveStart) / cam.moveDur);
      const e = easeInOut(t);

      cam.x = lerp(cam.x, cam.tx, e);
      cam.y = lerp(cam.y, cam.ty, e);
      cam.zoom = lerp(cam.zoom, cam.tz, e);

      if (t >= 1) {
        cam.moving = false;
        cam.stateAt = now;
        if (lockLine) lockLine.textContent = "LOCKED";
        for (let i = 0; i < 6; i++) spawnBlip();
      }
    } else {
      if (now - cam.stateAt > cam.pauseDur) pickNewTarget();
    }
  }

  // ---- Scan line ----
  const scan = { y: 0, speed: 70 };

  // ---- Resize ----
  function resize() {
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", resize, { passive: true });
  resize();

  buildCity();
  pickNewTarget();

  // ---- Render helpers ----
  function drawBackground(w, h) {
    ctx.fillStyle = C.DARK;
    ctx.fillRect(0, 0, w, h);

    // screen grid
    const grid = 52;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= w; x += grid) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += grid) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.strokeStyle = "rgba(88,183,255,0.06)";
    ctx.stroke();

    // vignette
    const g = ctx.createRadialGradient(
      w * 0.5,
      h * 0.35,
      40,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.7
    );
    g.addColorStop(0, "rgba(88,183,255,0.10)");
    g.addColorStop(0.35, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function worldToScreen(wx, wy, w, h) {
    return [
      (wx - cam.x) * cam.zoom + w * 0.5,
      (wy - cam.y) * cam.zoom + h * 0.5,
    ];
  }

  function drawPolyline(pts, wPx, stroke) {
    if (pts.length < 2) return;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = wPx;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
    ctx.stroke();
  }

  function drawRoadWithVolume(pts, wPx, type) {
    // casing pass (depth)
    const casing = type === "main" ? C.ROAD_CASING : C.ROAD_CASING_SOFT;
    drawPolyline(pts, wPx * 1.85, casing);

    // glow pass (soft)
    if (type === "main") drawPolyline(pts, wPx * 2.25, C.ROAD_GLOW_MAIN);
    else if (type === "sec") drawPolyline(pts, wPx * 2.0, C.ROAD_GLOW_SEC);

    // core pass
    const core =
      type === "main"
        ? C.ROAD_MAIN
        : type === "sec"
        ? C.ROAD_SEC
        : C.ROAD_LOCAL;
    drawPolyline(pts, wPx, core);

    // inner highlight (thin center line) for major roads
    if (type === "main" && wPx > 2.2) {
      drawPolyline(pts, Math.max(1, wPx * 0.35), "rgba(88,183,255,0.12)");
    }
  }

  function drawWater(w, h) {
    if (!WORLD.water.polys.length) return;

    // fill
    ctx.save();
    ctx.fillStyle = C.WATER_FILL;

    for (const poly of WORLD.water.polys) {
      ctx.beginPath();
      const [sx0, sy0] = worldToScreen(poly[0].x, poly[0].y, w, h);
      ctx.moveTo(sx0, sy0);
      for (let i = 1; i < poly.length; i++) {
        const [sx, sy] = worldToScreen(poly[i].x, poly[i].y, w, h);
        ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
    }

    // shoreline stroke
    ctx.strokeStyle = C.SHORE;
    ctx.lineWidth = 1;
    for (const poly of WORLD.water.polys) {
      ctx.beginPath();
      const [sx0, sy0] = worldToScreen(poly[0].x, poly[0].y, w, h);
      ctx.moveTo(sx0, sy0);
      for (let i = 1; i < poly.length; i++) {
        const [sx, sy] = worldToScreen(poly[i].x, poly[i].y, w, h);
        ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBlocks(w, h) {
    // soft parcel fills make it read like a city rather than random lines
    for (const b of WORLD.blocks) {
      const [sx, sy] = worldToScreen(b.x, b.y, w, h);
      if (sx < -160 || sy < -160 || sx > w + 160 || sy > h + 160) continue;

      const bw = b.w * cam.zoom;
      const bh = b.h * cam.zoom;
      if (bw < 8 || bh < 8) continue;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(b.rot);

      // parks: darker, smoother fill
      if (b.kind === "park") {
        ctx.fillStyle = "rgba(88,183,255,0.018)";
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
        ctx.strokeStyle = "rgba(88,183,255,0.05)";
        ctx.lineWidth = 1;
        ctx.strokeRect(-bw * 0.5 + 0.5, -bh * 0.5 + 0.5, bw, bh);
      } else {
        ctx.fillStyle = C.BLOCK_FILL;
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);

        // subtle edge (gives volume to blocks)
        ctx.strokeStyle = C.BLOCK_EDGE;
        ctx.lineWidth = 1;
        ctx.strokeRect(-bw * 0.5 + 0.5, -bh * 0.5 + 0.5, bw, bh);
      }

      ctx.restore();
    }
  }

  function drawBridges(w, h) {
    if (!WORLD.bridges.length) return;

    for (const br of WORLD.bridges) {
      const [sx, sy] = worldToScreen(br.x, br.y, w, h);
      if (sx < -120 || sy < -120 || sx > w + 120 || sy > h + 120) continue;

      const len = br.len * cam.zoom;
      const ww = br.w * cam.zoom * 0.25;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(br.ang);

      // bridge casing
      ctx.strokeStyle = "rgba(0,0,0,0.45)";
      ctx.lineWidth = Math.max(2, ww * 1.55);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-len * 0.5, 0);
      ctx.lineTo(len * 0.5, 0);
      ctx.stroke();

      // bridge core
      ctx.strokeStyle = "rgba(88,183,255,0.18)";
      ctx.lineWidth = Math.max(1, ww);
      ctx.beginPath();
      ctx.moveTo(-len * 0.5, 0);
      ctx.lineTo(len * 0.5, 0);
      ctx.stroke();

      // tiny ticks like supports
      if (cam.zoom > 1.1) {
        ctx.strokeStyle = "rgba(88,183,255,0.10)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = -3; k <= 3; k++) {
          const x = (k / 3) * (len * 0.5);
          ctx.moveTo(x, -ww * 0.9);
          ctx.lineTo(x, ww * 0.9);
        }
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  function drawCity(w, h, now) {
    // precompute screen pts for roads
    const screenRoads = WORLD.roads.map((road) => {
      const pts = [];
      for (let i = 0; i < road.pts.length; i += road.type === "local" ? 2 : 1) {
        const p = road.pts[i];
        const [sx, sy] = worldToScreen(p.x, p.y, w, h);
        if (sx < -180 || sy < -180 || sx > w + 180 || sy > h + 180) continue;
        pts.push({ sx, sy, wx: p.x, wy: p.y });
      }
      return { road, pts };
    });

    // water first (so land sits above)
    drawWater(w, h);

    // blocks before roads/buildings (so streets cut through)
    drawBlocks(w, h);

    // Roads: locals -> sec -> main
    const drawOrder = ["local", "sec", "main"];
    for (const typ of drawOrder) {
      for (const sr of screenRoads) {
        const road = sr.road;
        if (road.type !== typ) continue;
        if (sr.pts.length < 2) continue;

        const wPx = Math.max(1, road.w * cam.zoom * 0.22);
        drawRoadWithVolume(sr.pts, wPx, road.type);
      }
    }

    // bridges on top of water/roads (nice readability)
    drawBridges(w, h);

    // Intersections (nodes)
    ctx.fillStyle = "rgba(88,183,255,0.10)";
    for (let i = 0; i < WORLD.nodes.length; i += 6) {
      const n = WORLD.nodes[i];
      if (isWater(n.x, n.y)) continue;
      const [sx, sy] = worldToScreen(n.x, n.y, w, h);
      if (sx < -40 || sy < -40 || sx > w + 40 || sy > h + 40) continue;
      const r0 = Math.max(1, 1.6 * cam.zoom);
      ctx.beginPath();
      ctx.arc(sx, sy, r0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Buildings
    for (const b of WORLD.buildings) {
      const [sx, sy] = worldToScreen(b.x, b.y, w, h);
      if (sx < -120 || sy < -120 || sx > w + 120 || sy > h + 120) continue;

      const bw = b.w * cam.zoom;
      const bh = b.h * cam.zoom;
      if (bw < 3 || bh < 3) continue;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(b.rot);

      if (!b.outlineOnly) {
        ctx.fillStyle = b.hot ? C.BLD_HOT : C.BLD_FILL;
        ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
      }

      ctx.strokeStyle = b.hot ? "rgba(88,183,255,0.25)" : C.OUTLINE;
      ctx.lineWidth = Math.max(1, Math.min(2, 0.9 * cam.zoom));
      ctx.strokeRect(-bw * 0.5 + 0.5, -bh * 0.5 + 0.5, bw, bh);

      if (b.hot && cam.zoom > 1.2) {
        ctx.strokeStyle = "rgba(88,183,255,0.10)";
        ctx.beginPath();
        ctx.moveTo(-bw * 0.35, -bh * 0.15);
        ctx.lineTo(bw * 0.35, -bh * 0.15);
        ctx.moveTo(-bw * 0.35, bh * 0.15);
        ctx.lineTo(bw * 0.35, bh * 0.15);
        ctx.stroke();
      }

      ctx.restore();
    }

    // Labels (street names) when zoomed in enough
    if (cam.zoom > 1.25) {
      ctx.save();
      ctx.font = "10px ui-monospace, Menlo, Consolas, monospace";
      ctx.fillStyle = "rgba(88,183,255,0.22)";

      for (const sr of screenRoads) {
        const road = sr.road;
        if (!road.name || sr.pts.length < 6) continue;
        if (road.type === "local") continue;

        const mid = sr.pts[(sr.pts.length / 2) | 0];
        ctx.fillText(road.name, mid.sx + 8, mid.sy - 6);
      }
      ctx.restore();
    }

    // Center crosshair
    const cx = w * 0.5,
      cy = h * 0.5;
    ctx.strokeStyle = "rgba(88,183,255,0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy);
    ctx.lineTo(cx + 18, cy);
    ctx.moveTo(cx, cy - 18);
    ctx.lineTo(cx, cy + 18);
    ctx.stroke();

    ctx.strokeStyle = "rgba(88,183,255,0.10)";
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.stroke();

    // Blips
    for (const p of WORLD.blips) {
      const t = (now - p.t0) / p.life;
      if (t < 0 || t > 1) continue;

      const [sx, sy] = worldToScreen(p.x, p.y, w, h);
      const fade = 1 - t;
      const a = 0.45 * fade * p.strength;

      ctx.fillStyle = `rgba(88,183,255,${a})`;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1, 1.4 * cam.zoom), 0, Math.PI * 2);
      ctx.fill();

      if (p.ring) {
        const rr = (8 + 36 * t) * cam.zoom;
        ctx.strokeStyle = `rgba(88,183,255,${a * 0.85})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  function drawScan(w, h, dt) {
    scan.y += (scan.speed * dt) / 1000;
    if (scan.y > h + 40) scan.y = -40;

    const y = scan.y;

    const band = ctx.createLinearGradient(0, y - 30, 0, y + 30);
    band.addColorStop(0, "rgba(88,183,255,0)");
    band.addColorStop(0.45, "rgba(88,183,255,0.06)");
    band.addColorStop(0.5, "rgba(88,183,255,0.16)");
    band.addColorStop(0.55, "rgba(88,183,255,0.06)");
    band.addColorStop(1, "rgba(88,183,255,0)");

    ctx.fillStyle = band;
    ctx.fillRect(0, y - 30, w, 60);

    ctx.strokeStyle = "rgba(88,183,255,0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }

  // ---- Loop ----
  let last = performance.now();
  function frame(now) {
    const dt = now - last;
    last = now;

    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    updateCamera(now);

    if (r01() < 0.04) spawnBlip();

    drawBackground(w, h);
    drawCity(w, h, now);
    drawScan(w, h, dt);

    if (sigLine && r01() < 0.03)
      sigLine.textContent = `${ri(12, 98)}.${ri(0, 9)} dB`;
    if (lockLine && !cam.moving && r01() < 0.02)
      lockLine.textContent = "LOCKED";

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
