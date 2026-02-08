/* ============================================================
   mic-picker.js
   - Adds mic device dropdown + live audio meter (getUserMedia)
   - NOTE: Web Speech SpeechRecognition still uses system default input.
     This picker helps you verify the correct mic + level.
   ============================================================ */

(function () {
  const hud = document.getElementById("hud");
  const panel = document.querySelector(".voicePanel");
  if (!hud || !panel) return;

  // Inject tiny UI row into the voice panel
  const body = panel.querySelector(".voiceBody");
  if (!body) return;

  const row = document.createElement("div");
  row.style.marginTop = "10px";
  row.innerHTML = `
      <div style="display:flex; gap:10px; align-items:center;">
        <span class="voiceBadge" style="min-width:78px;">MIC</span>
        <select id="micSelect"
          style="flex:1; background:rgba(0,0,0,.35); border:1px solid rgba(88,183,255,.18);
                 color:rgba(88,183,255,.85); font-size:11px; padding:6px 8px; outline:none;">
          <option>Loading…</option>
        </select>
        <button id="micTestBtn" class="vBtn" type="button">TEST</button>
      </div>
      <div style="margin-top:8px; display:flex; gap:10px; align-items:center;">
        <span class="voiceBadge" style="min-width:78px;">LEVEL</span>
        <div style="flex:1; height:10px; border:1px solid rgba(88,183,255,.14); background:rgba(0,0,0,.25);">
          <div id="micLevelFill" style="height:100%; width:0%; background:linear-gradient(90deg, rgba(88,183,255,.15), rgba(88,183,255,.55));"></div>
        </div>
      </div>
      <div style="margin-top:8px; color:rgba(88,183,255,.55); font-size:11px; line-height:1.35;">
        Note: The built-in SpeechRecognition usually follows your <b>system default mic</b>.
        Use TEST to confirm which mic has audio, then set it as default in Windows if needed.
      </div>
    `;
  body.appendChild(row);

  const micSelect = row.querySelector("#micSelect");
  const micTestBtn = row.querySelector("#micTestBtn");
  const micLevelFill = row.querySelector("#micLevelFill");

  let stream = null;
  let audioCtx = null;
  let analyser = null;
  let raf = 0;

  function stopTest() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (stream) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {}
    }
    stream = null;
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {}
    }
    audioCtx = null;
    analyser = null;
    micLevelFill.style.width = "0%";
    micTestBtn.textContent = "TEST";
  }

  async function listMics() {
    // Must request permission once for labels to show in Chrome
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop());
    } catch {}

    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === "audioinput");

    micSelect.innerHTML = "";
    if (!mics.length) {
      micSelect.innerHTML = `<option>No mics found</option>`;
      return;
    }

    for (const d of mics) {
      const opt = document.createElement("option");
      opt.value = d.deviceId;
      opt.textContent = d.label || `Microphone (${d.deviceId.slice(0, 6)}…)`;
      micSelect.appendChild(opt);
    }
  }

  function meterLoop() {
    if (!analyser) return;

    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);

    // rough RMS
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / data.length);

    // map to %
    const pct = Math.max(0, Math.min(1, rms * 3.2)) * 100;
    micLevelFill.style.width = pct.toFixed(1) + "%";

    raf = requestAnimationFrame(meterLoop);
  }

  async function startTest() {
    stopTest();

    const deviceId = micSelect.value;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });

      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      src.connect(analyser);

      micTestBtn.textContent = "STOP";
      meterLoop();
    } catch (e) {
      stopTest();
      alert(
        "Could not start mic test. Check permissions and device availability."
      );
    }
  }

  micTestBtn.addEventListener("click", () => {
    if (stream) stopTest();
    else startTest();
  });

  // refresh list on device changes
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener("devicechange", listMics);
  }

  // init
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    micSelect.innerHTML = `<option>Mic picker unsupported</option>`;
  } else {
    listMics();
  }
})();
