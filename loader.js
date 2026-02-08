const WEBSITE_NAME = "Terminal";
const RUN_MS = 6000;
const AFTER_DONE_FADE_OUT_MS = 700;
const WAIT_AFTER_FADE_OUT_MS = 1000;
const TERMINAL_SHOW_MS = 2000;

// ✅ NEW: wait 3 seconds after loader fully fades out
const WAIT_BEFORE_HUD_MS = 3000;

const overlay = document.getElementById("overlay");
const scroller = document.getElementById("scroller");
const term = document.getElementById("term");
const terminalWord = document.getElementById("terminalWord");
const hud = document.getElementById("hud");

const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function targetLen() {
  const r = Math.random();
  if (r < 0.4) return rand(6, 22);
  if (r < 0.78) return rand(24, 55);
  if (r < 0.93) return rand(60, 110);
  if (r < 0.985) return rand(120, 200);
  return rand(220, 360);
}

function bar(len) {
  const ch = Math.random() < 0.86 ? "-" : Math.random() < 0.5 ? "=" : "—";
  return ch.repeat(len);
}

function dashBar() {
  return bar(targetLen());
}

function padToLen(s, len) {
  if (s.length >= len) return s;

  const tails = [
    () =>
      ` :: ${pick([
        "id",
        "trace",
        "ctx",
        "node",
        "pid",
        "tid",
        "seg",
        "blk",
        "map",
        "nonce",
      ])}=${Math.random().toString(16).slice(2, rand(6, 16))}`,
    () =>
      ` ${pick(["+", "-", "~", "^", "|", "&"])} ${pick([
        "ok",
        "cache",
        "hit",
        "miss",
        "warm",
        "cold",
        "ready",
        "sync",
      ])}`,
    () =>
      ` ${pick(["/api", "/v1", "/edge", "/core", "/ui", "/net"])}/${pick([
        "session",
        "kernel",
        "router",
        "shader",
        "atlas",
        "fonts",
        "audio",
      ])}?v=${rand(1, 999)}`,
    () =>
      ` ${pick(["t=", "ms=", "ttl=", "mem=", "cpu=", "io="])}${rand(
        1,
        9999
      )}${pick(["", "ms", "s", "%", "MB"])}`,
    () => ` :: ${bar(rand(6, 20))}`,
  ];

  while (s.length < len) {
    s += pick(tails)();
    if (s.length > len + 40) break;
  }
  return s;
}

function makeLine() {
  const verbs = [
    "load",
    "init",
    "link",
    "verify",
    "compile",
    "mount",
    "sync",
    "prime",
    "cache",
    "dispatch",
    "resolve",
    "patch",
    "hydrate",
    "commit",
    "probe",
    "warmup",
  ];
  const nouns = [
    "kernel",
    "runtime",
    "renderer",
    "router",
    "session",
    "shader",
    "atlas",
    "audio",
    "fonts",
    "config",
    "sandbox",
    "pipeline",
    "telemetry",
    "scheduler",
    "driver",
    "module",
    "buffer",
    "stream",
  ];
  const mods = [
    "core",
    "ui",
    "net",
    "gfx",
    "auth",
    "edge",
    "db",
    "cache",
    "vm",
    "cdn",
    "bus",
    "ecs",
    "io",
    "ops",
    "ipc",
    "fs",
  ];
  const codes = [
    "OK",
    "READY",
    "PASS",
    "DONE",
    "STABLE",
    "200",
    "204",
    "304",
    "MISS",
    "HIT",
  ];
  const token = () => Math.random().toString(16).slice(2, rand(6, 20));
  const tiny = () =>
    pick([
      "OK",
      "..",
      "::",
      "->",
      "++",
      "--",
      "/",
      "[]",
      "{}",
      "( )",
      "ping",
      "ack",
      "*",
    ]);

  const style = rand(1, 18);
  if (style <= 6) return dashBar();
  if (style === 7) return tiny();
  if (style === 8) return `${tiny()} ${pick(codes)}`;

  let base;
  if (style === 9)
    base = `GET /${pick(mods)}/${pick(nouns)}?v=${rand(1, 999)} -> ${pick(
      codes
    )}`;
  else if (style === 10)
    base = `${pick(verbs)}:${pick(nouns)} -> ${pick(codes)}`;
  else if (style === 11)
    base = `const ${pick(mods)}_${rand(1, 999)}="${token()}";`;
  else if (style === 12)
    base = `ws wss://edge.${WEBSITE_NAME.toLowerCase()}.io/${pick(
      mods
    )} :: nonce=${token()} :: ${pick(codes)}`;
  else if (style === 13)
    base = `compile ${pick(nouns)}.${pick([
      "mjs",
      "wasm",
      "json",
      "frag",
      "vert",
    ])} :: target=${pick(["webgl2", "wasm32", "x64"])} :: ${pick(codes)}`;
  else if (style === 14)
    base = `verifyIntegrity sha256:${token()}${token()}${token()} :: policy=${pick(
      ["strict", "standard", "relaxed"]
    )} :: ${pick(codes)}`;
  else if (style === 15)
    base = `route /${pick(mods)}/${pick(nouns)} -> /${pick(mods)}/${pick(
      nouns
    )} :: ttl=${rand(10, 7200)}s :: ${pick(["hit", "miss", "revalidated"])}`;
  else base = `trace ${token()} :: ${token()} :: ${pick(codes)}`;

  const len = targetLen();
  if (Math.random() < 0.78) base = padToLen(base, len);
  return base;
}

const pool = [];
pool.push(`boot ${WEBSITE_NAME} --mode=init`);
pool.push(dashBar());
pool.push(`initializing terminal pipeline...`);
pool.push(dashBar());
for (let i = 0; i < 900; i++) pool.push(makeLine());

const lines = [];
const MAX_KEEP = 1800;

function render(cursor = true) {
  // ✅ cursor sticks to last line (no newline)
  const text =
    lines.join("\n") + (cursor ? `<span class="cursor"></span>` : "");
  term.innerHTML = text;
}

function scrollToBottom() {
  scroller.scrollTop = scroller.scrollHeight;
}

function speedAt(t01) {
  const ramp = 0.55 + 0.9 * Math.min(1, t01 * 1.6);
  const settle = 1.0 - 0.25 * Math.max(0, t01 - 0.55) * 1.2;
  const pulse =
    1.0 +
    0.35 * Math.sin(t01 * Math.PI * 10) +
    0.18 * Math.sin(t01 * Math.PI * 23);
  return Math.max(0.25, ramp * settle * pulse);
}

let start = performance.now();
let last = start;
let index = 0;
let carry = 0;

function tick(now) {
  const elapsed = now - start;
  const t01 = Math.min(1, elapsed / RUN_MS);
  const dt = now - last;
  last = now;

  const baseLps = 40;
  const lps = baseLps * speedAt(t01);

  let burst = 1.0;
  if (Math.random() < 0.03) burst = 0.15;
  if (Math.random() < 0.05) burst = 1.8;

  carry += (dt / 1000) * lps * burst;

  const add = Math.floor(carry);
  carry -= add;

  for (let i = 0; i < add; i++) {
    lines.push(pool[index % pool.length]);
    index++;
    if (lines.length > MAX_KEEP) lines.shift();
  }

  render(true);
  scrollToBottom();

  if (elapsed < RUN_MS) {
    requestAnimationFrame(tick);
  } else {
    lines.push(dashBar());
    lines.push(
      `DONE :: ${WEBSITE_NAME} runtime stable — entering interactive mode`
    );
    lines.push(dashBar());
    render(false);
    scrollToBottom();

    // fade out loader overlay
    setTimeout(() => {
      overlay.classList.add("hide");

      // show big Terminal word briefly (like before)
      setTimeout(() => {
        overlay.classList.remove("hide");
        term.textContent = "";
        terminalWord.classList.add("show");

        setTimeout(() => {
          overlay.classList.add("hide");

          // ✅ after loader fades out, wait 3s, then show HUD
          setTimeout(() => {
            hud.classList.add("show");
          }, WAIT_BEFORE_HUD_MS);
        }, TERMINAL_SHOW_MS);
      }, WAIT_AFTER_FADE_OUT_MS);
    }, AFTER_DONE_FADE_OUT_MS);
  }
}

render(true);
scrollToBottom();
requestAnimationFrame(tick);
