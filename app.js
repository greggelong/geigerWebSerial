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

// ---------- Shaders (Circular Cloud-Chamber Shockwave) ----------
const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uImpulse;
  uniform float uCpm;
  uniform float uPixelRatio;
  uniform float uChamberRadius;
  uniform vec2 uShockCenter;

  attribute vec2 aUv;
  attribute vec3 aRandom;
  attribute float aSize;

  varying vec2 vUv;
  varying float vEnergy;
  varying float vRimFade;

  void main() {
    vUv = aUv;

    vec3 pos = position;
    float rNorm = length(pos.xy) / max(0.001, uChamberRadius);
    vRimFade = 1.0 - smoothstep(0.84, 1.02, rNorm);

    vec2 toPt = pos.xy - uShockCenter;
    float dist = length(toPt) + 0.001;
    vec2 radial = toPt / dist;

    // Subtle ambient background shimmer from CPM (~19 baseline -> 127+ Am-241)
    float ambient = clamp((uCpm - 10.0) / 50.0, 0.05, 1.6);
    pos.x += sin(uTime * 1.4 + aRandom.x * 12.0) * 0.04 * ambient;
    pos.y += cos(uTime * 1.7 + aRandom.y * 12.0) * 0.04 * ambient;

    // Click shockwave: stronger near the hit, still tears across the chamber
    float wave = exp(-abs(dist - uImpulse * 5.2) * 0.72);
    float upset = uImpulse * (0.45 + wave * 1.35) * (0.5 + 0.5 * aRandom.z);

    pos.xy += radial * upset * 2.1 + aRandom.xy * upset * 1.35;
    pos.z += (aRandom.z * 2.0 + wave * 1.6) * uImpulse;

    vEnergy = clamp(upset * 0.8 + ambient * 0.15, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * uPixelRatio * (1.0 + upset * 1.6) * (9.0 / max(1.5, -mv.z));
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
    vec3 ember = vec3(0.95, 0.62, 0.25);
    col = mix(col, mix(col, ember, 0.55), vEnergy * 0.65);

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

  // Slightly denser grid so the inscribed circle still has ~36k particles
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

      // Map circular coordinates onto the centered webcam aspect window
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
      uCpm: { value: 19 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uChamberRadius: { value: radius },
      uShockCenter: { value: new THREE.Vector2(0, 0) },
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
let lastSimMs = 0;
let nextBeepAtMs = 0;
const clock = new THREE.Clock();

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
  const cpmScale = Math.min(1.6, Math.max(0.25, smoothCpm / 19));

  const ticks = bridge.consumePulseTicks() + manualBurstQueue;
  manualBurstQueue = 0;

  if (ticks > 0) {
    const capped = Math.min(ticks, 8);
    totalClicks += capped;
    impulse = Math.min(1.85, impulse + capped * 0.16 * Math.min(1.4, cpmScale));

    const angle = Math.random() * Math.PI * 2;
    const dist = Math.sqrt(Math.random()) * 3.4;
    material.uniforms.uShockCenter.value.set(
      Math.cos(angle) * dist,
      Math.sin(angle) * dist,
    );

    playBeep(smoothCpm);
  }

  // Rate-driven beeping so high CPM (e.g. 127+ Am-241) sounds noticeably faster
  const effectiveRate = Math.max(1, smoothCpm);
  const clicksPerSec = Math.min(22, Math.max(0.35, effectiveRate / 6));
  const intervalMs = 1000 / clicksPerSec;
  if (nowMs >= nextBeepAtMs) {
    nextBeepAtMs = nowMs + intervalMs * (0.7 + Math.random() * 0.6);
    playBeep(smoothCpm);
  }

  // Spring-like decay back to the webcam chamber
  impulse = Math.max(0, impulse - dt * 1.15);

  if (!videoEl) drawFallback(t);

  material.uniforms.uTime.value = t;
  material.uniforms.uImpulse.value = impulse;
  material.uniforms.uCpm.value = smoothCpm;
  material.uniforms.uVideo.value = activeTex;

  const rotY = Math.sin(t * 0.15) * 0.08;
  points.rotation.y = rotY;
  if (chamberRing) chamberRing.rotation.y = rotY;

  renderer.render(scene, camera);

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
