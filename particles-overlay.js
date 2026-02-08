// particles-overlay.js
(() => {
  // =========================
  // 0) Hook TerminalAPI WITHOUT editing terminal code
  // =========================
  const HOOK_STATE = {
    installed: false,
    lastCmd: "",
  };

  function installTerminalHook() {
    if (HOOK_STATE.installed) return;
    HOOK_STATE.installed = true;

    const api = (window.TerminalAPI = window.TerminalAPI || {});
    const prevRun = api.run ? api.run.bind(api) : null;
    const prevPrint = api.print ? api.print.bind(api) : null;

    // Wrap .run so voice-hud commands can be intercepted
    api.run = function (cmd) {
      try {
        const s = String(cmd ?? "");
        HOOK_STATE.lastCmd = s;
        handleCommand(s, { source: "TerminalAPI.run" });
      } catch {}
      if (prevRun) return prevRun(cmd);
    };

    // Optional: allow us to print into the terminal if it exists
    api.print =
      api.print ||
      function (line) {
        if (prevPrint) return prevPrint(line);
        // if terminal hasn't bound print yet, ignore
      };

    // Also intercept actual typing in the input (Enter key) WITHOUT modifying terminal JS
    // (This works because we add a capturing listener before the terminal handler runs.)
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter") return;
        const el = document.activeElement;
        if (!el) return;
        if (el.id !== "termInput") return;
        // Let the terminal process it too; we just "peek"
        handleCommand(el.value, { source: "termInput.enter" });
      },
      true // capture
    );
  }

  // Try immediately + retry a few times (in case scripts load later)
  installTerminalHook();
  const hookRetry = setInterval(() => {
    installTerminalHook();
    if (window.TerminalAPI && window.TerminalAPI.run) {
      clearInterval(hookRetry);
    }
  }, 250);
  setTimeout(() => clearInterval(hookRetry), 8000);

  // =========================
  // 1) Overlay DOM (fullscreen black + menu + exit)
  // =========================
  const overlay = document.createElement("div");
  overlay.id = "fxOverlay";
  overlay.style.cssText = `
      position:fixed; inset:0; z-index:9999;
      background:#000;
      display:none;
      touch-action:none;
    `;

  const ui = document.createElement("div");
  ui.style.cssText = `
      position:absolute; inset:0;
      pointer-events:none;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: rgba(88,183,255,0.9);
    `;

  const topBar = document.createElement("div");
  topBar.style.cssText = `
      position:absolute; left:16px; right:16px; top:14px;
      display:flex; gap:10px; align-items:center; justify-content:space-between;
      pointer-events:auto;
    `;

  const title = document.createElement("div");
  title.textContent = "FX OVERLAY";
  title.style.cssText = `
      letter-spacing:.22em; font-size:12px;
      padding:8px 10px;
      border:1px solid rgba(88,183,255,0.18);
      background: rgba(0,0,0,0.35);
    `;

  const rightBtns = document.createElement("div");
  rightBtns.style.cssText = `display:flex; gap:10px;`;

  function mkBtn(label) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = `
        pointer-events:auto;
        background: rgba(0,0,0,0.35);
        border: 1px solid rgba(88,183,255,0.18);
        color: rgba(88,183,255,0.85);
        font-size: 11px;
        letter-spacing: .12em;
        padding: 8px 10px;
        cursor:pointer;
      `;
    b.onmouseenter = () => (b.style.borderColor = "rgba(88,183,255,0.38)");
    b.onmouseleave = () => (b.style.borderColor = "rgba(88,183,255,0.18)");
    return b;
  }

  const btnMenu = mkBtn("MENU");
  const btnExit = mkBtn("EXIT");
  rightBtns.append(btnMenu, btnExit);
  topBar.append(title, rightBtns);

  const hint = document.createElement("div");
  hint.style.cssText = `
      position:absolute; left:16px; bottom:16px;
      font-size:11px; letter-spacing:.08em;
      color: rgba(88,183,255,0.65);
      pointer-events:none;
    `;
  hint.textContent = "Type: fx <name> | fx menu | fx off   •   Esc exits";

  const menu = document.createElement("div");
  menu.style.cssText = `
      position:absolute; inset:0;
      display:none;
      background:#000;
      pointer-events:auto;
      padding:70px 22px 22px 22px;
    `;

  const menuBox = document.createElement("div");
  menuBox.style.cssText = `
      max-width:720px; margin:0 auto;
      border:1px solid rgba(88,183,255,0.18);
      background: rgba(0,0,0,0.45);
      padding:16px;
      box-shadow: 0 0 40px rgba(88,183,255,0.06);
    `;
  menuBox.innerHTML = `
      <div style="letter-spacing:.22em; font-size:12px; margin-bottom:10px;">FX MENU</div>
      <div style="color: rgba(88,183,255,0.7); font-size:11px; line-height:1.6;">
        <div>• <b>fx jack</b> renders particle text</div>
        <div>• <b>fx menu</b> opens this menu</div>
        <div>• <b>fx off</b> closes the overlay</div>
        <div style="margin-top:10px; opacity:.85;">
          Exit: press <b>Esc</b> or click <b>EXIT</b>
        </div>
      </div>
    `;
  menu.appendChild(menuBox);

  overlay.appendChild(ui);
  ui.append(topBar, hint, menu);
  document.body.appendChild(overlay);

  // =========================
  // 2) Three.js setup
  // =========================
  let renderer, scene, camera, points, geo, mat;
  let animId = 0;

  function ensureThree() {
    if (renderer) return;
    if (!window.THREE) {
      console.error(
        "[fx] THREE not found. Load three.min.js before particles-overlay.js"
      );
      return;
    }

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.style.cssText = `position:absolute; inset:0; display:block;`;
    overlay.insertBefore(renderer.domElement, overlay.firstChild);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);

    camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.1,
      3000
    );
    camera.position.set(0, 0, 420);

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));

    window.addEventListener("resize", () => {
      if (!renderer || !camera) return;
      renderer.setSize(window.innerWidth, window.innerHeight);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    });
  }

  function cleanupPoints() {
    if (!points) return;
    try {
      scene.remove(points);
      geo && geo.dispose();
      mat && mat.dispose();
    } catch {}
    points = null;
    geo = null;
    mat = null;
  }

  // Canvas-sampled particle text (no extra libs)
  function makeParticleText(word) {
    ensureThree();
    if (!renderer) return;

    cleanupPoints();

    const text = String(word || "HELLO")
      .trim()
      .slice(0, 18)
      .toUpperCase();

    const c = document.createElement("canvas");
    const ctx = c.getContext("2d", { willReadFrequently: true });
    const W = 900;
    const H = 260;
    c.width = W;
    c.height = H;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);

    ctx.font = "900 150px ui-monospace, Menlo, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.shadowColor = "rgba(88,183,255,0.6)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = "rgba(88,183,255,1)";
    ctx.fillText(text, W / 2, H / 2);

    const img = ctx.getImageData(0, 0, W, H).data;

    const positions = [];
    const colors = [];
    const step = 5;

    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        const i = (y * W + x) * 4;
        const a = img[i + 3];
        if (a > 30) {
          const px = (x - W / 2) * 0.55;
          const py = (H / 2 - y) * 0.55;
          const pz = (Math.random() - 0.5) * 18;

          positions.push(px, py, pz);

          const jitter = (Math.random() - 0.5) * 0.08;
          colors.push(0.35 + jitter, 0.72 + jitter, 1.0, 1.0);
        }
      }
    }

    geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3)
    );
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));

    mat = new THREE.PointsMaterial({
      size: 2.2,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });

    points = new THREE.Points(geo, mat);
    scene.add(points);
  }

  // =========================
  // 3) Gesture wiring (no camera code here)
  // =========================
  // If your gesture-hud.js exposes data, put it on window.GestureState
  // Example:
  // window.GestureState = { x:-1..1, y:-1..1, pinch:0..1 }
  function readGesture() {
    const g = window.GestureState;
    if (!g) return null;
    return {
      x: Number(g.x ?? 0) || 0,
      y: Number(g.y ?? 0) || 0,
      pinch: Math.max(0, Math.min(1, Number(g.pinch ?? 0) || 0)),
    };
  }

  // =========================
  // 4) Show/hide + menu
  // =========================
  function showOverlay() {
    overlay.style.display = "block";
    menu.style.display = "none";
    ensureThree();
    startLoop();
  }

  function hideOverlay() {
    menu.style.display = "none";
    overlay.style.display = "none";
    stopLoop();
  }

  function showMenu() {
    showOverlay();
    menu.style.display = "block";
  }

  btnExit.onclick = () => hideOverlay();
  btnMenu.onclick = () => showMenu();

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay.style.display === "block") {
      hideOverlay();
    }
  });

  // =========================
  // 5) Animation loop
  // =========================
  let t0 = performance.now();

  function startLoop() {
    if (animId) return;
    t0 = performance.now();
    animId = requestAnimationFrame(loop);
  }

  function stopLoop() {
    if (!animId) return;
    cancelAnimationFrame(animId);
    animId = 0;
  }

  function loop(now) {
    animId = requestAnimationFrame(loop);
    if (!renderer || !scene || !camera) return;

    const g = readGesture();
    if (points) {
      // idle drift
      points.rotation.y += 0.0025;
      points.rotation.x += 0.0012;

      // gesture influence (if available)
      if (g) {
        points.rotation.y += g.x * 0.02;
        points.rotation.x += -g.y * 0.02;
        const s = 1 + g.pinch * 0.22;
        points.scale.set(s, s, s);
      }
    }

    renderer.render(scene, camera);
  }

  // =========================
  // 6) Command parser
  // =========================
  function normalize(s) {
    return String(s ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[^\w\s.:/-]+/g, "")
      .toLowerCase();
  }

  function handleCommand(raw, meta = {}) {
    const original = String(raw ?? "").trim();
    if (!original) return;

    const cmd = normalize(original);

    // Only react to fx commands
    if (!cmd.startsWith("fx")) return;

    // fx off
    if (cmd === "fx off" || cmd === "fx exit" || cmd === "fx close") {
      hideOverlay();
      return;
    }

    // fx menu
    if (cmd === "fx menu") {
      showMenu();
      return;
    }

    // fx <name>
    const m = original.match(/^\s*fx\s+(.+)\s*$/i);
    const word = m ? m[1] : "";
    const cleaned = String(word)
      .trim()
      .replace(/[.,!?]+$/g, "");
    if (!cleaned) {
      showMenu();
      return;
    }

    showOverlay();
    makeParticleText(cleaned);
  }

  // For debugging: allow manual calls
  window.FX = {
    show: showOverlay,
    hide: hideOverlay,
    menu: showMenu,
    text: (t) => {
      showOverlay();
      makeParticleText(t);
    },
  };

  // Also listen for voice/other scripts that might dispatch this
  // (won't require terminal edits)
  window.addEventListener("TerminalRun", (e) => {
    try {
      const cmd = e && e.detail ? e.detail.cmd : "";
      handleCommand(cmd, { source: "TerminalRunEvent" });
    } catch {}
  });
})();
