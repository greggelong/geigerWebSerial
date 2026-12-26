import * as THREE from "three";

const bridge = new window.SerialBridge({
  board: "Arduino Uno R3",
  baudRate: 115200,
  names: ["pulse", "cpm"],
  smoothing: 0.25,
});

// ---------- Renderer / Scene / Camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x0b0a09, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  100,
);
camera.position.z = 8.5;

// ---------- Large Instrument CPM Readout (Corner) ----------
const readoutEl = document.createElement("div");
readoutEl.id = "cpmReadout";
readoutEl.style.cssText = [
  "position:fixed",
  "right:24px",
  "bottom:22px",
  "z-index:20",
  "pointer-events:none",
  "text-align:right",
  "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace",
  "color:#f4d39c",
  "text-shadow:0 2px 14px rgba(0,0,0,0.85)",
  "line-height:1",
  "user-select:none",
].join(";");
readoutEl.innerHTML = [
  '<div style="font-size:11px;letter-spacing:0.18em;opacity:0.72;margin-bottom:4px;">CPM · J305</div>',
  '<div id="cpmValue" style="font-size:76px;font-weight:700;font-variant-numeric:tabular-nums;">19</div>',
  '<div id="cpmMeta" style="font-size:12px;opacity:0.78;margin-top:6px;font-variant-numeric:tabular-nums;">~0.12 uSv/h · SIM</div>',
].join("");
document.body.appendChild(readoutEl);
const cpmValueEl = document.getElementById("cpmValue");
const cpmMetaEl = document.getElementById("cpmMeta");

// ---------- Fallback Source (before camera starts) ----------
const fallbackCanvas = document.createElement("canvas");
fallbackCanvas.width = 320;
fallbackCanvas.height = 240;
const fallbackCtx = fallbackCanvas.getContext("2d");
const fallbackTex = new THREE.CanvasTexture(fallbackCanvas);
fallbackTex.colorSpace = THREE.SRGBColorSpace;
fallbackTex.flipY = false;

let videoEl = null;
let activeTex = fallbackTex;
let sourceAspect = 4 / 3;

// ---------- Shaders (Multi-Center Cloud-Chamber Shockwaves) ----------
const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uImpulse;
  uniform float uImpulseB;
  uniform float uAgitation;
  uniform float uCpm;
  uniform float uPixelRatio;
  uniform float uChamberRadius;
  uniform vec2 uShockCenter;
  uniform vec2 uShockCenterB;

  attribute vec2 aUv;
  attribute vec3 aRandom;
  attribute float aSize;

  varying vec2 vUv;
  varying float vEnergy;
  varying float vRimFade;

  float shockField(vec2 p, vec2 center, float imp, vec3 rnd) {
    vec2 toPt = p - center;
    float dist = length(toPt) + 0.001;
    float wave = exp(-abs(dist - imp * 4.8) * 0.78);
    return imp * (0.35 + wave * 1.45) * (0.45 + 0.55 * rnd.z);
  }

  void main() {
    vUv = aUv;

    vec3 pos = position;
    float rNorm = length(pos.xy) / max(0.001, uChamberRadius);
    vRimFade = 1.0 - smoothstep(0.84, 1.02, rNorm);

    // Sustained agitation scales strongly from 19 CPM baseline to 127+ Am-241
    float ag = clamp(uAgitation, 0.0, 2.2);
    float shimmerFreq = 1.4 + ag * 3.2;
    pos.x += sin(uTime * shimmerFreq + aRandom.x * 16.0) * (0.03 + ag * 0.14);
    pos.y += cos(uTime * (shimmerFreq * 1.22) + aRandom.y * 16.0) * (0.03 + ag * 0.14);

    vec2 dirA = normalize(pos.xy - uShockCenter + vec2(1e-4));
    vec2 dirB = normalize(pos.xy - uShockCenterB + vec2(1e-4));

    float sA = shockField(pos.xy, uShockCenter, uImpulse, aRandom);
    float sB = shockField(pos.xy, uShockCenterB, uImpulseB, aRandom.yzx);

    // Continuous micro-ionizations across the chamber at high CPM
    float cell = sin(pos.x * 2.4 + uTime * (2.5 + ag * 5.0) + aRandom.x * 6.28)
               * cos(pos.y * 2.4 - uTime * (2.1 + ag * 4.5) + aRandom.y * 6.28);
    float micro = max(0.0, cell) * ag * 0.28 * aRandom.z;

    float upset = sA + sB + micro;

    pos.xy += dirA * sA * 1.85 + dirB * sB * 1.65 + aRandom.xy * upset * 1.25;
    pos.z += (sA + sB) * 1.45 + aRandom.z * (uImpulse + uImpulseB + ag * 0.65);

    vEnergy = clamp(upset * 0.72 + ag * 0.18, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * uPixelRatio * (1.0 + upset * 1.35) * (9.0 / max(1.5, -mv.z));
    gl_PointSize = clamp(gl_PointSize, 1.0, 64.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uVideo;
  varying vec2 vUv;
  varying float vEnergy;
  varying float vRimFade;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5 || vRimFade <= 0.01) discard;
    float mask = smoothstep(0.5, 0.15, d);

    vec3 col = texture2D(uVideo, vUv).rgb;
    vec3 ember = vec3(0.98, 0.62, 0.22);
    col = mix(col, mix(col, ember, 0.65), clamp(vEnergy * 0.75, 0.0, 0.85));

    gl_FragColor = vec4(col, mask * vRimFade * (0.78 + 0.22 * vEnergy));
  }
`;

let points = null;
let material = null;
let chamberRing = null;

function buildChamberRing(radius) {
  if (chamberRing) {
    scene.remove(chamberRing);
    chamberRing.geometry.dispose();
    chamberRing.material.dispose();
  }
  const segments = 160;
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0.05),
    );
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: 0xe0943e,
    transparent: true,
    opacity: 0.42,
  });
  chamberRing = new THREE.LineLoop(geo, mat);
  scene.add(chamberRing);
}

function buildParticles(count = 46000) {
  const diameter = 9.2;
  const radius = diameter * 0.5;

  const side = Math.round(Math.sqrt(count / (Math.PI * 0.25)));
  const positions = [];
  const uvs = [];
  const randoms = [];
  const sizes = [];

  for (let gy = 0; gy < side; gy++) {
    for (let gx = 0; gx < side; gx++) {
      const nx = (gx + 0.5) / side;
      const ny = (gy + 0.5) / side;
      const dx = nx * 2 - 1;
      const dy = ny * 2 - 1;
      if (dx * dx + dy * dy > 1.0) continue;

      const aspectScale = sourceAspect >= 1 ? 1 / sourceAspect : sourceAspect;
      const uvX = 0.5 + dx * 0.5 * (sourceAspect >= 1 ? aspectScale : 1.0);
      const uvY = 0.5 + dy * 0.5 * (sourceAspect < 1 ? aspectScale : 1.0);

      positions.push(dx * radius, dy * radius, 0);
      uvs.push(1.0 - uvX, uvY); // mirrored selfie UV, right-side up
      randoms.push(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random());
      sizes.push(1.6 + Math.random() * 2.2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("aUv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("aRandom", new THREE.Float32BufferAttribute(randoms, 3));
  geo.setAttribute("aSize", new THREE.Float32BufferAttribute(sizes, 1));

  material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uImpulse: { value: 0 },
      uImpulseB: { value: 0 },
      uAgitation: { value: 0.12 },
      uCpm: { value: 19 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uChamberRadius: { value: radius },
      uShockCenter: { value: new THREE.Vector2(0, 0) },
      uShockCenterB: { value: new THREE.Vector2(1.2, -0.8) },
      uVideo: { value: activeTex },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  if (points) {
    scene.remove(points);
    points.geometry.dispose();
    points.material.dispose();
  }
  points = new THREE.Points(geo, material);
  scene.add(points);
  buildChamberRing(radius);
}

buildParticles();

// ---------- Web Audio Speaker-Safe Beep Bus ----------
let audioCtx = null;
let masterGain = null;
let compressor = null;
let clicksEnabled = false;
let totalClicks = 0;

function ensureAudioBus() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 18;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.08;

  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.35;

  compressor.connect(masterGain).connect(audioCtx.destination);
}

function playBeep(cpmRate = 19) {
  if (!clicksEnabled) return;
  ensureAudioBus();
  if (audioCtx.state === "suspended") audioCtx.resume();

  const now = audioCtx.currentTime;
  const highRate = Math.min(1, Math.max(0, (cpmRate - 19) / 140));
  const dur = 0.011 - highRate * 0.004;
  const baseFreq = 1150 + highRate * 750 + (Math.random() - 0.5) * 180;

  const osc = audioCtx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.28, now + dur);

  const env = audioCtx.createGain();
  const peak = 0.14 - highRate * 0.05;
  env.gain.setValueAtTime(0.0001, now);
  env.gain.linearRampToValueAtTime(peak, now + 0.0015);
  env.gain.exponentialRampToValueAtTime(0.0001, now + dur);

  osc.connect(env).connect(compressor);
  osc.start(now);
  osc.stop(now + dur + 0.002);
}

// ---------- Camera Start ----------
async function startCamera() {
  if (videoEl) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      facingMode: "user",
    },
    audio: false,
  });
  videoEl = document.createElement("video");
  videoEl.playsInline = true;
  videoEl.muted = true;
  videoEl.srcObject = stream;
  await videoEl.play();

  sourceAspect = videoEl.videoWidth / videoEl.videoHeight || 4 / 3;
  activeTex = new THREE.VideoTexture(videoEl);
  activeTex.colorSpace = THREE.SRGBColorSpace;
  buildParticles();
}

// ---------- Bridge UI Wiring ----------
const statusEl = document.getElementById("status");
const hudEl = document.getElementById("hud");
const boardSelect = document.getElementById("boardSelect");
const baudSelect = document.getElementById("baudSelect");
const customBaud = document.getElementById("customBaud");
const varNamesInput = document.getElementById("varNamesInput");
const barEl = document.getElementById("bar");
const topHoverZone = document.getElementById("topHoverZone");

bridge.addStatusListener((msg) => {
  statusEl.textContent = msg;
});

function getBaud() {
  return baudSelect.value === "custom"
    ? Number(customBaud.value) || 115200
    : Number(baudSelect.value);
}

baudSelect.addEventListener("change", () => {
  customBaud.style.display =
    baudSelect.value === "custom" ? "inline-block" : "none";
});

document.getElementById("applyNamesBtn").addEventListener("click", () => {
  bridge.setVariableNames(varNamesInput.value.split(","));
});

document.getElementById("camBtn").addEventListener("click", () => {
  startCamera().catch((err) => {
    statusEl.textContent = `Camera error: ${err.message}`;
  });
});

let simEnabled = true;
const simBtn = document.getElementById("simToggleBtn");
simBtn.addEventListener("click", () => {
  simEnabled = !simEnabled;
  simBtn.classList.toggle("active", simEnabled);
  simBtn.textContent = simEnabled ? "Demo Sim: ON" : "Demo Sim: OFF";
});

const audioBtn = document.getElementById("audioBtn");
audioBtn.addEventListener("click", () => {
  clicksEnabled = !clicksEnabled;
  audioBtn.classList.toggle("active", clicksEnabled);
  audioBtn.textContent = clicksEnabled ? "Clicks: ON" : "Clicks: OFF";
  if (clicksEnabled) playBeep(19);
});

const autoHideBtn = document.getElementById("autoHideBtn");
let autoHide = false;
let hideTimer = null;
const scheduleHide = () => {
  clearTimeout(hideTimer);
  if (!autoHide) return;
  hideTimer = setTimeout(() => {
    if (!barEl.contains(document.activeElement))
      document.body.classList.add("ui-hidden");
  }, 400);
};
autoHideBtn.addEventListener("click", () => {
  autoHide = !autoHide;
  autoHideBtn.classList.toggle("active", autoHide);
  autoHideBtn.textContent = autoHide ? "Auto-Hide: ON" : "Auto-Hide: OFF";
  if (autoHide) scheduleHide();
  else document.body.classList.remove("ui-hidden");
});
topHoverZone.addEventListener("pointerenter", () => {
  clearTimeout(hideTimer);
  document.body.classList.remove("ui-hidden");
});
barEl.addEventListener("pointerleave", scheduleHide);

const connectBtn = document.getElementById("connectBtn");
const disconnectBtn = document.getElementById("disconnectBtn");
connectBtn.addEventListener("click", async () => {
  bridge.board = boardSelect.value;
  bridge.setVariableNames(varNamesInput.value.split(","));
  const ok = await bridge.connect(getBaud());
  if (ok) {
    connectBtn.disabled = true;
    disconnectBtn.disabled = false;
  }
});
disconnectBtn.addEventListener("click", async () => {
  await bridge.disconnect();
  connectBtn.disabled = false;
  disconnectBtn.disabled = true;
});

document.getElementById("exportJsonBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(bridge.toConfigObject(), null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "serial-config-j305.json";
  a.click();
});

document
  .getElementById("configFileInput")
  .addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    bridge.applyConfig(JSON.parse(await file.text()));
    varNamesInput.value = bridge.names.join(", ");
    e.target.value = "";
  });

let manualBurstQueue = 0;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    manualBurstQueue += 3;
  }
});

// ---------- Animation Loop ----------
let impulse = 0;
let impulseB = 0;
let slotToggle = false;
let lastSimMs = 0;
let nextBeepAtMs = 0;
let nextDisturbanceAtMs = 0;
const clock = new THREE.Clock();

function triggerShock(strength = 1.0) {
  const angle = Math.random() * Math.PI * 2;
  const dist = Math.sqrt(Math.random()) * 3.4;
  const cx = Math.cos(angle) * dist;
  const cy = Math.sin(angle) * dist;

  slotToggle = !slotToggle;
  if (slotToggle) {
    material.uniforms.uShockCenter.value.set(cx, cy);
    impulse = Math.min(2.2, impulse + strength);
  } else {
    material.uniforms.uShockCenterB.value.set(cx, cy);
    impulseB = Math.min(2.2, impulseB + strength);
  }
}

function drawFallback(t) {
  fallbackCtx.fillStyle = "#12100e";
  fallbackCtx.fillRect(0, 0, fallbackCanvas.width, fallbackCanvas.height);
  fallbackCtx.strokeStyle = "rgba(224, 148, 62, 0.35)";
  for (let i = 0; i < 12; i++) {
    const y = (t * 28 + i * 24) % fallbackCanvas.height;
    fallbackCtx.beginPath();
    fallbackCtx.moveTo(0, y);
    fallbackCtx.lineTo(fallbackCanvas.width, y);
    fallbackCtx.stroke();
  }
  fallbackTex.needsUpdate = true;
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  const nowMs = performance.now();

  if (!bridge.isConnected && simEnabled) {
    if (nowMs - lastSimMs >= 50) {
      lastSimMs = nowMs;
      const ticks = Math.random() < 0.016 ? (Math.random() < 0.15 ? 2 : 1) : 0;
      const simCpm = Math.round(
        19 + Math.sin(t * 0.4) * 3 + (Math.random() * 4 - 2),
      );
      bridge.setSimulatedValues([ticks, simCpm]);
    }
  } else {
    bridge.updateSmoothing();
  }

  const cpm = typeof bridge.vars.cpm === "number" ? bridge.vars.cpm : 19;
  const smoothCpm =
    typeof bridge.smooth.cpm === "number" ? bridge.smooth.cpm : cpm;

  const ticks = bridge.consumePulseTicks() + manualBurstQueue;
  manualBurstQueue = 0;

  if (ticks > 0) {
    const capped = Math.min(ticks, 8);
    totalClicks += capped;
    triggerShock(Math.min(1.6, 0.55 + capped * 0.18));
    playBeep(smoothCpm);
  }

  // Map beep rate directly to CPM (e.g. 19 CPM -> ~0.32/s, 127 CPM -> ~2.1/s, scaled for speaker clarity)
  const effectiveCpm = Math.max(0, smoothCpm);
  const clicksPerSec = Math.min(20, Math.max(0.1, (effectiveCpm / 60) * 1.4));
  const beepIntervalMs = 1000 / clicksPerSec;
  if (nowMs >= nextBeepAtMs) {
    nextBeepAtMs = nowMs + beepIntervalMs * (0.6 + Math.random() * 0.8);
    playBeep(effectiveCpm);
  }

  // Map disturbance count/frequency to CPM so 127+ CPM visibly tears the cloud
  const disturbancesPerSec = Math.min(
    10,
    Math.max(0.15, (effectiveCpm / 60) * 1.2),
  );
  const shockIntervalMs = 1000 / disturbancesPerSec;
  if (nowMs >= nextDisturbanceAtMs) {
    nextDisturbanceAtMs =
      nowMs + shockIntervalMs * (0.55 + Math.random() * 0.9);
    const strength = Math.min(1.4, 0.25 + effectiveCpm / 160);
    triggerShock(strength);
  }

  const agitation = Math.min(2.0, Math.max(0.05, (effectiveCpm - 10) / 85));
  impulse = Math.max(0, impulse - dt * 1.25);
  impulseB = Math.max(0, impulseB - dt * 1.25);

  if (!videoEl) drawFallback(t);

  material.uniforms.uTime.value = t;
  material.uniforms.uImpulse.value = impulse;
  material.uniforms.uImpulseB.value = impulseB;
  material.uniforms.uAgitation.value = agitation;
  material.uniforms.uCpm.value = smoothCpm;
  material.uniforms.uVideo.value = activeTex;

  const rotY = Math.sin(t * 0.15) * 0.08;
  points.rotation.y = rotY;
  if (chamberRing) chamberRing.rotation.y = rotY;

  renderer.render(scene, camera);

  const approxUsVh = (effectiveCpm / 153.8).toFixed(2);
  const modeLabel = bridge.isConnected ? "LIVE" : "SIM";
  cpmValueEl.textContent = String(Math.round(cpm));
  cpmMetaEl.textContent = `~${approxUsVh} uSv/h · ${modeLabel}`;

  hudEl.textContent = `J305 CPM: ${cpm} (smooth ${smoothCpm.toFixed(1)}) | Clicks: ${totalClicks} | Space: test pulse`;
}
animate();

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (material)
    material.uniforms.uPixelRatio.value = Math.min(window.devicePixelRatio, 2);
});
