// Lightweight Cinema Marquee Web Audio Synthesizer
let audioCtx = null;
let soundEnabled = true;

function getCtx() {
  if (!soundEnabled) return null;
  if (!audioCtx && typeof window !== 'undefined') {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
}

export function isSoundEnabled() {
  return soundEnabled;
}

function playTone(freq, duration, type = 'triangle', gainVal = 0.08, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playClick() {
  playTone(520, 0.06, 'sine', 0.045);
}

export function playCorrect(streak = 1) {
  const boost = Math.min(streak - 1, 5) * 35;
  playTone(523.25 + boost, 0.14, 'triangle', 0.08, 0);
  playTone(659.25 + boost, 0.22, 'triangle', 0.09, 0.08);
}

export function playWrong() {
  playTone(210, 0.16, 'sawtooth', 0.055, 0);
  playTone(165, 0.24, 'sawtooth', 0.05, 0.11);
}

export function playLifeline() {
  playTone(440, 0.09, 'sine', 0.06, 0);
  playTone(587.33, 0.12, 'sine', 0.06, 0.07);
}

export function playFanfare() {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => playTone(n, 0.28, 'triangle', 0.08, i * 0.09));
}

export function playBuzzer(teamIdx = 0) {
  const base = [440, 587.33, 523.25, 659.25][teamIdx % 4];
  playTone(base, 0.11, 'square', 0.065, 0);
  playTone(base * 1.25, 0.18, 'triangle', 0.08, 0.06);
}
