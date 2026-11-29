// Reads the real Chris off the lecture facecam so pixel Chris can copy him.
// Every few frames the cam video is shrunk to 32x18 greyscale and diffed against the previous
// sample: how much changed (energy), where along x it changed (his position on stage), and how
// much of it was up high (hands up by his head). Calibrated on the real clips: frame-diff
// energy sits around 0.001 when he's still and 0.006-0.010 when he's gesturing or walking.
const GW = 32, GH = 18, N = GW * GH;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function makeMimic() {
  const c = document.createElement("canvas"); c.width = GW; c.height = GH;
  const x = c.getContext("2d", { willReadFrequently: true });
  let prev = null, fast = 0, slow = 0, cx = 0.5, hi = 0, lastT = -1, ok = true;
  const col = new Float32Array(GW);

  function reset() { prev = null; fast = 0; slow = 0; lastT = -1; }

  // returns { energy 0..1, cx 0..1, hi 0..1, spike bool } or null when there's nothing to read
  function sample(video) {
    if (!ok || !video || video.readyState < 2 || video.currentTime === lastT) return null;
    lastT = video.currentTime;
    let d;
    try { x.drawImage(video, 0, 0, GW, GH); d = x.getImageData(0, 0, GW, GH).data; }
    catch { ok = false; return null; } // tainted canvas etc.: just stop mimicking
    const g = new Uint8Array(N);
    for (let i = 0; i < N; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
    if (!prev) { prev = g; return null; }
    col.fill(0);
    let sum = 0, top = 0;
    for (let i = 0; i < N; i++) {
      const v = Math.abs(g[i] - prev[i]);
      if (v < 6) continue;             // compression shimmer
      sum += v; col[i % GW] += v;
      if (((i / GW) | 0) < 8) top += v; // rows 0-7: his head and anything raised to it
    }
    prev = g;
    const e = sum / N / 255;
    if (e > 0.06) { reset(); prev = g; return null; } // a camera cut, not Chris moving
    fast += (e - fast) * 0.45;
    slow += (e - slow) * 0.06;
    if (sum > 0 && e > 0.0015) {
      let m = 0; for (let k = 0; k < GW; k++) m += k * col[k];
      cx += (m / sum / (GW - 1) - cx) * 0.25;
      hi += (top / sum - hi) * 0.3;
    }
    const spike = fast > 0.0045 && fast > slow * 1.9;
    return { energy: clamp(fast / 0.007, 0, 1), cx, hi, spike };
  }
  return { sample, reset };
}
