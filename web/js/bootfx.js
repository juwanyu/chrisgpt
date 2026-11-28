// Boot screen background: 80 tiles (60 real lecture slides + 20 frames of Chris) spiral out of a
// vortex toward the viewer. Each tile flickers between the real frame and pixelated versions of it.
// Tiles come from one sprite atlas (web/media/boot-atlas.jpg, built by scripts/build_atlas.py).

const LEVELS = [1, 4, 8, 16]; // pixel block sizes: real, light, medium, chunky

export function startBootFx(canvas) {
  const ctx = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, dpr = 1, raf = 0, alive = true, warp = 0, fade = 0;
  let meta = null, sheets = null;
  const t0 = performance.now();

  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
  };
  resize(); addEventListener("resize", resize);

  // pre-render the atlas at each pixelation level once
  const img = new Image();
  Promise.all([fetch("media/boot-atlas.json").then((r) => r.json()), new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = "media/boot-atlas.jpg"; })])
    .then(([m]) => {
      meta = m;
      sheets = LEVELS.map((b) => {
        if (b === 1) return img;
        const small = document.createElement("canvas");
        small.width = Math.ceil(img.width / b); small.height = Math.ceil(img.height / b);
        const s = small.getContext("2d"); s.imageSmoothingEnabled = true; s.drawImage(img, 0, 0, small.width, small.height);
        const big = document.createElement("canvas"); big.width = img.width; big.height = img.height;
        const g = big.getContext("2d"); g.imageSmoothingEnabled = false; g.drawImage(small, 0, 0, big.width, big.height);
        return big;
      });
      tiles = meta.tiles.map((t, i) => ({
        ...t, i,
        a: i * 2.39996,                // golden angle: even spread around the vortex
        z: ((i * 0.6180339) % 1) * 0.95 + 0.05,
        r: 0.55 + ((i * 7) % 5) * 0.22,
        spin: ((i % 7) - 3) * 0.04,
      }));
    })
    .catch(() => {});

  let tiles = [];
  // pixel dust swirling with the tiles
  const dust = Array.from({ length: 140 }, (_, i) => ({ a: Math.random() * 6.283, z: Math.random(), r: 0.2 + Math.random() * 2.2, c: i % 9 === 0 ? "#ff5d5d" : i % 4 === 0 ? "#ffd34e" : "#8fa6ff" }));

  let last = performance.now();
  const frame = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000;
    fade = Math.min(1, fade + dt * 1.5);
    const speed = (calm ? 0.02 : 0.11) * (1 + warp * 9);
    const rot = t * (calm ? 0.03 : 0.22) + warp * warp * 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = `rgba(12,15,28,${warp ? 0.35 : 1})`; // motion trails during the warp
    ctx.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.46, F = Math.min(W, H) * 0.42;

    for (const d of dust) {
      d.z -= dt * speed * 1.6; if (d.z <= 0.03) d.z += 1;
      const ang = d.a + rot * 1.3 + (1 - d.z) * 2.2, k = F / d.z;
      const x = cx + Math.cos(ang) * d.r * k * 0.5, y = cy + Math.sin(ang) * d.r * k * 0.5;
      const s = Math.max(1, Math.round(3 / d.z / 3));
      ctx.globalAlpha = fade * Math.min(1, (1 - d.z) * 1.5);
      ctx.fillStyle = d.c; ctx.fillRect(Math.round(x), Math.round(y), s, s);
    }

    if (sheets) {
      ctx.imageSmoothingEnabled = false;
      for (const p of tiles) { p.z -= dt * speed; if (p.z <= 0.04) p.z += 1; }
      const order = tiles.slice().sort((a, b) => b.z - a.z);
      for (const p of order) {
        const k = F / p.z;
        const ang = p.a + rot + (1 - p.z) * 1.8; // twist: tiles spiral as they approach
        const x = cx + Math.cos(ang) * p.r * k * 0.55, y = cy + Math.sin(ang) * p.r * k * 0.55;
        const w = meta.tw * (k / F) * 0.32, h = meta.th * (k / F) * 0.32;
        if (x + w < -40 || x - w > W + 40 || y + h < -40 || y - h > H + 40) continue;
        // real <-> pixel flicker: a wave runs through the tiles; Chris stays mostly pixel-art
        const wave = Math.sin(t * 1.4 - p.i * 0.55 + p.z * 4);
        let lvl = wave > 0.55 ? 0 : wave > 0.05 ? 1 : wave > -0.5 ? 2 : 3;
        if (p.chris && wave < 0.75) lvl = Math.max(lvl, 2);
        const sx = (p.i % meta.cols) * meta.tw, sy = Math.floor(p.i / meta.cols) * meta.th;
        // keep the logo and the credit line readable: tiles fade out near the centre and the bottom edge
        const ex = (x - cx) / (W * 0.3), ey = (y - cy) / (H * 0.24);
        const clear = Math.min(1, Math.max(0.12, (Math.hypot(ex, ey) - 0.75) * 1.6)) * Math.min(1, Math.max(0.15, (H - 70 - y) / 80));
        ctx.globalAlpha = fade * Math.min(1, (1 - p.z) * 2.2) * Math.min(1, p.z * 6) * clear;
        ctx.save();
        ctx.translate(x, y); ctx.rotate(ang * 0.12 + p.spin * t);
        ctx.fillStyle = p.chris ? "#ffd34e" : "#0a0c18";
        const o = Math.max(2, w * 0.03);
        ctx.fillRect(-w / 2 - o, -h / 2 - o, w + 2 * o, h + 2 * o);
        ctx.drawImage(sheets[lvl], sx, sy, meta.tw, meta.th, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    warp() { const s = performance.now(); const step = () => { warp = Math.min(1, (performance.now() - s) / 700); if (warp < 1 && alive) requestAnimationFrame(step); }; step(); },
    stop() { alive = false; cancelAnimationFrame(raf); removeEventListener("resize", resize); },
  };
}
