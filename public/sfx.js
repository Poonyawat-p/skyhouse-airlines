// Audio engine for Skyhouse Airlines Control Tower.
// Prefers real recorded Foley/SFX samples from /sfx/*.mp3 (Cloudflare Workers Static Assets),
// with graceful fallback to Web Audio tones when a sample file is not yet placed.

let ctx = null;
let master = null;
let noiseBuf = null;
let muted = false;
let volume = 0.8;

export const SFX_MANIFEST = {
  countdown: { src: "/sfx/countdown-tick.mp3", gain: 0.85 },
  launch: { src: "/sfx/cabin-chime-takeoff.mp3", gain: 0.9 },
  clash: { src: "/sfx/clash-impact.mp3", gain: 0.95, cooldownMs: 500 },
  event_alert: { src: "/sfx/event-alert.mp3", gain: 0.9, cooldownMs: 500 },
  warp: { src: "/sfx/skywarp.mp3", gain: 0.85 },
  hijack: { src: "/sfx/skyjack-boom.mp3", gain: 0.9 },
  trap_arm: { src: "/sfx/trap-arm.mp3", gain: 0.65 },
  trap_hit: { src: "/sfx/trap-hit.mp3", gain: 0.9 },
  santa_start: { src: "/sfx/santa-bells.mp3", gain: 0.85 },
  santa_win: { src: "/sfx/santa-win.mp3", gain: 0.9 },
  santa_lose: { src: "/sfx/santa-lose.mp3", gain: 0.9 },
  auction_start: { src: "/sfx/auction-gavel.mp3", gain: 0.85, cooldownMs: 400 },
  final_tick: { src: "/sfx/stopwatch-tick.mp3", gain: 0.65 },
  game_end: { src: "/sfx/victory-fanfare.mp3", gain: 0.95 },
};

const bufferCache = new Map();
const pendingLoads = new Map();
const missingKeys = new Set();
const lastPlayedAt = new Map();

function ensureCtx() {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    master.connect(comp);
    comp.connect(ctx.destination);
  }
  return ctx;
}

async function loadSample(key) {
  const entry = SFX_MANIFEST[key];
  if (!entry || missingKeys.has(key)) return null;
  if (bufferCache.has(key)) return bufferCache.get(key);
  if (pendingLoads.has(key)) return pendingLoads.get(key);

  const c = ensureCtx();
  if (!c) return null;

  const task = fetch(entry.src)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((arr) => c.decodeAudioData(arr))
    .then((buf) => {
      bufferCache.set(key, buf);
      return buf;
    })
    .catch((err) => {
      console.warn(`[sfx] failed to load ${key} (${entry.src}):`, err);
      missingKeys.add(key);
      return null;
    })
    .finally(() => {
      pendingLoads.delete(key);
    });

  pendingLoads.set(key, task);
  return task;
}

export function preloadAllSfx() {
  if (typeof window === "undefined") return Promise.resolve();
  return Promise.all(Object.keys(SFX_MANIFEST).map((k) => loadSample(k))).then(() => undefined);
}

function playBuffer(key, buf, opts = {}) {
  const c = ensureCtx();
  if (!c || c.state !== "running" || !buf || muted) return false;
  const entry = SFX_MANIFEST[key] || {};
  const src = c.createBufferSource();
  src.buffer = buf;

  const jitter = opts.jitter ?? entry.jitter ?? 0;
  const baseRate = opts.rate ?? 1;
  src.playbackRate.value = jitter > 0 ? baseRate * (1 + (Math.random() * 2 - 1) * jitter) : baseRate;

  const g = c.createGain();
  g.gain.value = opts.gain ?? entry.gain ?? 0.8;
  src.connect(g);
  g.connect(master);
  src.start();
  return true;
}

function tryPlaySample(key, opts = {}, fallbackFn = null) {
  const c = ensureCtx();
  if (!c || muted || volume <= 0) return;
  const entry = SFX_MANIFEST[key] || {};
  const cd = entry.cooldownMs || 0;
  if (cd > 0) {
    const nowMs = performance.now();
    const prevMs = lastPlayedAt.get(key) || 0;
    if (nowMs - prevMs < cd) return;
    lastPlayedAt.set(key, nowMs);
  }
  const runPlay = () => {
    if (c.state !== "running" || muted || volume <= 0) return;
    const cached = bufferCache.get(key);
    if (cached) {
      playBuffer(key, cached, opts);
      return;
    }
    if (!missingKeys.has(key)) {
      loadSample(key).then((buf) => {
        if (buf) playBuffer(key, buf, opts);
        else if (fallbackFn) fallbackFn();
      });
      return;
    }
    if (fallbackFn) fallbackFn();
  };
  if (c.state === "suspended") {
    c.resume().then(runPlay).catch(() => {});
    return;
  }
  runPlay();
}

function syncMasterGain() {
  if (master && ctx) {
    master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.015);
  }
}

export function setMuted(nextMuted) {
  muted = Boolean(nextMuted);
  syncMasterGain();
}

export function isMuted() {
  return muted;
}

export function setVolume(nextVol) {
  const n = Number(nextVol);
  if (!Number.isFinite(n)) return;
  volume = Math.max(0, Math.min(1, n));
  syncMasterGain();
}

export function getVolume() {
  return volume;
}

function getNoiseBuffer(c) {
  if (noiseBuf) return noiseBuf;
  const len = Math.floor(c.sampleRate * 2);
  noiseBuf = c.createBuffer(1, len, c.sampleRate);
  const data = noiseBuf.getChannelData(0);
  // Soft pink-ish filtered noise for smooth jet whoosh
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.997 * b0 + w * 0.029;
    b1 = 0.985 * b1 + w * 0.032;
    b2 = 0.95 * b2 + w * 0.048;
    data[i] = (b0 + b1 + b2 + w * 0.08) * 1.4;
  }
  return noiseBuf;
}

function playTone(c, { freq, freqEnd, type = "sine", start = 0, dur = 0.4, attack = 0.012, gain = 0.25 }) {
  const t = c.currentTime + start;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);

  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  osc.connect(g);
  g.connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.04);
}

export function unlockAudio() {
  const c = ensureCtx();
  if (!c) return Promise.resolve(false);
  const done = (ok) => {
    if (ok) preloadAllSfx();
    return ok;
  };
  if (c.state === "suspended") {
    return c.resume().then(() => done(c.state === "running")).catch(() => false);
  }
  return Promise.resolve(done(c.state === "running"));
}

export function isAudioReady() {
  return Boolean(ctx && ctx.state === "running");
}

// 3, 2, 1: Mechanical cockpit switch / chime rising slightly in pitch
export function playCountdown(digit) {
  const rate = digit === 1 ? 1.12 : digit === 2 ? 1.06 : 1.0;
  tryPlaySample("countdown", { rate }, () => playCountdownSynth(digit));
}

function playCountdownSynth(digit) {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  const tones = {
    3: { ping: 523.25, sub: 92 },  // C5
    2: { ping: 659.25, sub: 108 }, // E5
    1: { ping: 783.99, sub: 126 }, // G5
  };
  const cfg = tones[digit] || tones[3];

  // Sub-bass radar pulse
  playTone(c, { freq: cfg.sub, freqEnd: 42, type: "sine", dur: 0.36, attack: 0.008, gain: 0.36 });
  // Main sonar chime + airy octave harmonic
  playTone(c, { freq: cfg.ping, type: "sine", dur: 0.58, attack: 0.01, gain: 0.24 });
  playTone(c, { freq: cfg.ping * 2, type: "triangle", dur: 0.35, attack: 0.015, gain: 0.06 });
}

// Takeoff + 1.5s ease-in morph whoosh + Control Tower chime arrival resolve
export function playLaunchSequence() {
  tryPlaySample("launch", {}, playLaunchSequenceSynth);
}

function playLaunchSequenceSynth() {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  const t0 = c.currentTime;

  // 1. Airline cabin chime ("Ding-Dong!" C6 -> G5 -> E6 warmth)
  playTone(c, { freq: 783.99, type: "sine", start: 0.0, dur: 0.55, attack: 0.01, gain: 0.2 });
  playTone(c, { freq: 1046.5, type: "sine", start: 0.14, dur: 0.85, attack: 0.012, gain: 0.26 });

  // 2. Ease-in jet turbine / map zoom whoosh (0.0s -> 1.5s matching mapStartZoom)
  const src = c.createBufferSource();
  src.buffer = getNoiseBuffer(c);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(140, t0);
  bp.frequency.exponentialRampToValueAtTime(2200, t0 + 1.45);

  const ng = c.createGain();
  ng.gain.setValueAtTime(0.0001, t0);
  ng.gain.exponentialRampToValueAtTime(0.28, t0 + 1.25);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.68);

  src.connect(bp);
  bp.connect(ng);
  ng.connect(master);
  src.start(t0);
  src.stop(t0 + 1.72);

  // 3. Rising warm turbine chord swell (C4 + G4 + C5) peaking at 1.45s
  const swellFilter = c.createBiquadFilter();
  swellFilter.type = "lowpass";
  swellFilter.frequency.setValueAtTime(240, t0);
  swellFilter.frequency.exponentialRampToValueAtTime(1900, t0 + 1.45);
  swellFilter.connect(master);

  for (const [f0, f1, amp] of [
    [130.81, 261.63, 0.1],
    [196.0, 392.0, 0.08],
    [261.63, 523.25, 0.07],
  ]) {
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f1, t0 + 1.45);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(amp, t0 + 1.28);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.75);
    osc.connect(g);
    g.connect(swellFilter);
    osc.start(t0);
    osc.stop(t0 + 1.8);
  }

  // 4. Crisp Control Tower Lock-in sparkle right as HUD & zoom settle (t = 1.45s)
  const chord = [523.25, 659.25, 783.99, 1174.66]; // Cmaj9 crystal shimmer
  chord.forEach((freq, idx) => {
    playTone(c, {
      freq,
      type: "sine",
      start: 1.42 + idx * 0.045,
      dur: 1.15,
      attack: 0.015,
      gain: 0.13,
    });
  });
}

// Skill 1: Skywarp Express — hyper-jump wind gust + crystalline bell
export function playWarpSfx() {
  tryPlaySample("warp", {}, playWarpSfxSynth);
}

function playWarpSfxSynth() {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  playTone(c, { freq: 220, freqEnd: 1760, type: "sawtooth", start: 0, dur: 0.36, attack: 0.01, gain: 0.16 });
  playTone(c, { freq: 440, freqEnd: 2640, type: "sine", start: 0.03, dur: 0.38, attack: 0.01, gain: 0.18 });
  [880, 1174.66, 1567.98].forEach((freq, idx) => {
    playTone(c, { freq, type: "triangle", start: 0.28 + idx * 0.05, dur: 0.45, attack: 0.01, gain: 0.14 });
  });
}

// Skill 2: Skyjack Bomb — real blast + jet pass
export function playHijackSfx() {
  tryPlaySample("hijack", {}, playHijackSfxSynth);
}

function playHijackSfxSynth() {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  const t0 = c.currentTime;
  playTone(c, { freq: 140, freqEnd: 32, type: "sine", start: 0, dur: 0.6, attack: 0.005, gain: 0.42 });
  playTone(c, { freq: 210, freqEnd: 55, type: "sawtooth", start: 0, dur: 0.38, attack: 0.005, gain: 0.22 });

  const src = c.createBufferSource();
  src.buffer = getNoiseBuffer(c);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(1600, t0);
  lp.frequency.exponentialRampToValueAtTime(160, t0 + 0.55);
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.001, t0);
  ng.gain.linearRampToValueAtTime(0.35, t0 + 0.015);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
  src.connect(lp);
  lp.connect(ng);
  ng.connect(master);
  src.start(t0);
  src.stop(t0 + 0.65);

  playTone(c, { freq: 740, freqEnd: 987.77, type: "square", start: 0.22, dur: 0.22, attack: 0.01, gain: 0.09 });
}

// Skill 3a: Phantom Snare armed (mechanical lock)
export function playTrapArmSfx() {
  tryPlaySample("trap_arm", {}, playTrapArmSfxSynth);
}

function playTrapArmSfxSynth() {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  playTone(c, { freq: 520, freqEnd: 340, type: "triangle", start: 0, dur: 0.16, attack: 0.006, gain: 0.14 });
  playTone(c, { freq: 780, freqEnd: 620, type: "sine", start: 0.08, dur: 0.22, attack: 0.006, gain: 0.12 });
}

// Skill 3b: Phantom Snare triggered! (metal trap snap + alarm)
export function playTrapHitSfx() {
  tryPlaySample("trap_hit", {}, playTrapHitSfxSynth);
}

function playTrapHitSfxSynth() {
  const c = ensureCtx();
  if (!c || c.state !== "running") return;
  const t0 = c.currentTime;
  // Sharp metallic snare snap
  playTone(c, { freq: 1100, freqEnd: 160, type: "sawtooth", start: 0, dur: 0.22, attack: 0.004, gain: 0.28 });
  playTone(c, { freq: 160, freqEnd: 48, type: "sine", start: 0.02, dur: 0.55, attack: 0.005, gain: 0.36 });

  const src = c.createBufferSource();
  src.buffer = getNoiseBuffer(c);
  const hp = c.createBiquadFilter();
  hp.type = "bandpass";
  hp.Q.value = 2.0;
  hp.frequency.setValueAtTime(2400, t0);
  hp.frequency.exponentialRampToValueAtTime(420, t0 + 0.35);
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.001, t0);
  ng.gain.linearRampToValueAtTime(0.3, t0 + 0.01);
  ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);
  src.connect(hp);
  hp.connect(ng);
  ng.connect(master);
  src.start(t0);
  src.stop(t0 + 0.42);

  // Ominous descending tritone alarm
  [622.25, 440, 311.13].forEach((freq, idx) => {
    playTone(c, { freq, type: "sawtooth", start: 0.12 + idx * 0.11, dur: 0.28, attack: 0.01, gain: 0.14 });
  });
}

// --- New real-Foley cue functions (play when /sfx/*.mp3 files are added) ---

export function playClashSfx() {
  tryPlaySample("clash");
}

export function playEventAlertSfx() {
  tryPlaySample("event_alert");
}

export function playSantaStartSfx() {
  tryPlaySample("santa_start");
}

export function playSantaWinSfx() {
  tryPlaySample("santa_win");
}

export function playSantaLoseSfx() {
  tryPlaySample("santa_lose", {}, playTrapHitSfxSynth);
}

export function playAuctionStartSfx() {
  tryPlaySample("auction_start");
}

export function playFinalTickSfx() {
  tryPlaySample("final_tick");
}

export function playGameEndSfx() {
  tryPlaySample("game_end");
}

export function playTestSfx() {
  tryPlaySample("countdown", { rate: 1.0 }, () => playCountdownSynth(1));
}
