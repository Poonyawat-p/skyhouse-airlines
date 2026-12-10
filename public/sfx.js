// Procedural Web Audio sound design for Skyhouse Airlines Control Tower.
// Zero external audio files; syncs with 3-2-1 countdown + 1.5s ease-in zoom morph.

let ctx = null;
let master = null;
let noiseBuf = null;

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
    master.gain.value = 0.72;
    master.connect(comp);
    comp.connect(ctx.destination);
  }
  return ctx;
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
  if (c.state === "suspended") {
    return c.resume().then(() => c.state === "running").catch(() => false);
  }
  return Promise.resolve(c.state === "running");
}

export function isAudioReady() {
  return Boolean(ctx && ctx.state === "running");
}

// 3, 2, 1: Aviation radar sonar ping + sub-bass impact rising in pitch
export function playCountdown(digit) {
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
