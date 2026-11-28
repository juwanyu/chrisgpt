// Tiny chiptune sound effects with WebAudio (square/triangle waves, no audio files).
let ac;
const ctx = () => (ac ??= new (window.AudioContext || window.webkitAudioContext)());

export const sound = { muted: localStorage.getItem("chrisgpt.muted") === "1" };

function tone(freq, start, dur, type = "square", vol = 0.06) {
  if (sound.muted) return;
  const a = ctx(), o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, a.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start); o.stop(a.currentTime + start + dur + 0.02);
}

export const sfx = {
  unlock() { ctx().resume?.(); },
  start() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.07, 0.12)); },
  blank() { tone(880, 0, 0.08); tone(1175, 0.09, 0.14); },
  key() { tone(1400 + Math.random() * 300, 0, 0.025, "square", 0.02); },
  coin() { tone(988, 0, 0.08); tone(1319, 0.08, 0.32); },
  bullseye() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.08, 0.16)); tone(2093, 0.34, 0.4, "triangle", 0.08); },
  meh() { tone(392, 0, 0.12, "triangle", 0.08); tone(330, 0.12, 0.2, "triangle", 0.08); },
  miss() { tone(220, 0, 0.18, "square", 0.05); tone(147, 0.18, 0.35, "square", 0.05); },
  tick() { tone(660, 0, 0.03, "square", 0.025); },
};
