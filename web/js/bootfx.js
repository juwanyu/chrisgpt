// Boot screen background: a wall of 80 tiles (60 real lecture slides + 20 frames of Chris) laid out
// in rows that slide sideways, alternating direction row by row. Each tile flickers between the
// real frame and pixelated versions of it as a diagonal wave sweeps across the grid.
// Tiles come from one sprite atlas (web/media/boot-atlas.jpg, built by scripts/build_atlas.py).

const LEVELS = [1, 4, 8, 16]; // pixel block sizes: real, light, medium, chunky
const PER_ROW = 10;           // atlas tiles per row (80 tiles -> 8 distinct rows)

export function startBootFx(canvas) {
  const ctx = canvas.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let W = 0, H = 0, dpr = 1, raf = 0, alive = true, exit = 0, fade = 0;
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
    })
    .catch(() => {});

  let last = performance.now();
  const frame = (now) => {
    if (!alive) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000;
    fade = Math.min(1, fade + dt * 3);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0c0f1c";
    ctx.fillRect(0, 0, W, H);

    if (sheets) {
      ctx.imageSmoothingEnabled = false;
      // grid geometry: ~6 rows on desktop, ~7 on tall phones; tiles keep the 16:9 atlas aspect
      const rows = Math.max(5, Math.min(8, Math.round(H / Math.max(90, Math.min(150, W / 6.5)))));
      const gap = Math.max(6, Math.round(H / 90));
      const th = (H - gap * (rows + 1)) / rows, tw = th * (meta.tw / meta.th);
      const stride = tw + gap;
      const cx = W / 2, cy = H * 0.46;
      const n = meta.tiles.length, distinct = Math.floor(n / PER_ROW);

      for (let r = 0; r < rows; r++) {
        const dir = r % 2 ? 1 : -1;
        const speed = (calm ? 6 : 28) + (r % 3) * 6;                    // px/s, slight per-row variety
        const push = exit * exit * W * 1.6;                               // exit: rows shoot off sideways
        const shift = dir * (t * speed + push) + r * stride * 0.37;       // tile k sits at k*stride + shift
        const y = gap + r * (th + gap);
        const base = (r % distinct) * PER_ROW;
        for (let k = Math.floor((-tw - shift) / stride); k <= Math.ceil((W - shift) / stride); k++) {
          const xx = k * stride + shift;
          const i = base + ((k % PER_ROW) + PER_ROW) % PER_ROW;
          const tile = meta.tiles[i];
          // real <-> pixel flicker: a diagonal wave sweeps the grid; Chris stays mostly pixel-art
          const wave = Math.sin(t * 1.6 - (xx / stride) * 0.6 - r * 0.8);
          let lvl = wave > 0.55 ? 0 : wave > 0.05 ? 1 : wave > -0.5 ? 2 : 3;
          if (tile.chris && wave < 0.75) lvl = Math.max(lvl, 2);
          // keep the logo and the credit line readable: tiles dim near the centre and the bottom edge
          const ex = (xx + tw / 2 - cx) / (W * 0.32), ey = (y + th / 2 - cy) / (H * 0.26);
          const clear = Math.min(1, Math.max(0.12, (Math.hypot(ex, ey) - 0.7) * 1.4)) * Math.min(1, Math.max(0.2, (H - 60 - y) / 90));
          ctx.globalAlpha = fade * clear * 0.9;
          ctx.fillStyle = tile.chris ? "#ffd34e" : "#05060e";
          ctx.fillRect(Math.round(xx) - 2, Math.round(y) - 2, Math.round(tw) + 4, Math.round(th) + 4);
          const sx = (i % meta.cols) * meta.tw, sy = Math.floor(i / meta.cols) * meta.th;
          ctx.drawImage(sheets[lvl], sx, sy, meta.tw, meta.th, Math.round(xx), Math.round(y), Math.round(tw), Math.round(th));
        }
      }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    // rows slide off the screen in alternating directions
    warp() { const s = performance.now(); const step = () => { exit = Math.min(1, (performance.now() - s) / 400); if (exit < 1 && alive) requestAnimationFrame(step); }; step(); },
    stop() { alive = false; cancelAnimationFrame(raf); removeEventListener("resize", resize); },
  };
}
