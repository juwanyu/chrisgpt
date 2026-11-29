// Pixel world for ChrisGPT. Everything is drawn in code on a 384x176 canvas and scaled up
// with nearest-neighbour (image-rendering: pixelated).
//
// Seven Stanford locations (setLocation), one per round. Chris can be re-dressed to match the
// lecture camera with setOutfit({ shirt, pattern: "solid" | "plaid" | "polo", pants, glasses }).
// Chris is a small procedural rig: a 24x36 local grid drawn at 2x, with two-bone IK arms,
// three head views (front / three-quarter / side) and swappable facial expressions, driven
// by an acting state machine while he lectures.

export const W = 384, H = 176, GROUND = 150;
export const SCREEN = { x: 180, y: 16, w: 184, h: 108 }; // keep in sync with .screen in CSS

const rect = (ctx, c, x, y, w, h) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// seeded RNG so static backgrounds look the same every load
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// =====================================================================================
//  CHRIS
// =====================================================================================
const C = {
  k: "#1a1020",
  hair: "#3b2618", hairHi: "#5c3c26",
  skin: "#e9b58c", skinSh: "#c98d66", cheek: "#e59f86", blush: "#e8907a",
  eye: "#1a1020", white: "#ffffff",
  beard: "#5a3a26", beardDk: "#3a2418", beardGr: "#9a8b7e",
  mouth: "#3a0d0d", teeth: "#f4efe6", tongue: "#b24a4a",
  shirt: "#7f97b3", shirtSh: "#5f7591", shirtHi: "#a7bbd0", button: "#eef3f8",
  tee: "#f2f2f2",
  jeans: "#2f3e5c", jeansSh: "#222d45",
  shoe: "#2a2220", belt: "#3a2a1e",
  sweat: "#8fd3ff", remote: "#20222c",
};
const LW = 24, LH = 36, S = 2;   // local grid + pixel scale
const MX = 14, MY = 10;          // margin (local px) around the sprite in the offscreen buffer
const OFF_W = (LW + MX * 2) * S, OFF_H = (LH + MY + 2) * S;

function painter(ctx, flip, pal = {}) {
  const p = (c, lx, ly, w = 1, h = 1) => {
    const x = flip ? LW - lx - w : lx;
    ctx.fillStyle = pal[c] || C[c] || c;
    ctx.fillRect((x + MX) * S, (ly + MY) * S, w * S, h * S);
  };
  p.pal = pal;
  return p;
}

// ---- outfits: derive shade / highlight / button colours from one base colour ----
const hex2rgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgb2hex = (r) => "#" + r.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
const mixHex = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); };
const lum = (h) => { const [r, g, b] = hex2rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
export function makeOutfit({ shirt = "#7f97b3", pattern = "solid", pants = "#2f3e5c", glasses = true } = {}) {
  const light = lum(shirt) > 0.62;
  const pal = {
    shirt, shirtSh: mixHex(shirt, "#141020", light ? 0.2 : 0.28), shirtHi: mixHex(shirt, "#ffffff", light ? 0.45 : 0.28),
    button: light ? mixHex(shirt, "#3a3050", 0.45) : mixHex(shirt, "#ffffff", 0.75),
    jeans: pants, jeansSh: mixHex(pants, "#0c0c18", 0.3),
    plaidA: mixHex(shirt, "#141020", 0.42), plaidB: mixHex(shirt, "#ffffff", 0.5), plaidC: mixHex(shirt, "#c0392b", 0.35),
  };
  return { pal, pattern, glasses };
}
function box(p, c, lx, ly, w, h) { p("k", lx - 1, ly - 1, w + 2, h + 2); p(c, lx, ly, w, h); }

// two-bone IK: shoulder -> elbow -> hand, elbow bends down/outward
const L1 = 5, L2 = 5.5;
function ik(sx, sy, tx, ty, side) {
  let dx = tx - sx, dy = ty - sy, d = Math.hypot(dx, dy);
  const max = L1 + L2 - 0.05;
  if (d > max) { dx *= max / d; dy *= max / d; d = max; }
  if (d < 1.5) { dy += 1.5; d = Math.hypot(dx, dy); }
  const a = Math.atan2(dy, dx);
  const A = Math.acos(clamp((d * d + L1 * L1 - L2 * L2) / (2 * d * L1), -1, 1));
  const cands = [a + A, a - A].map((ang) => ({ x: sx + L1 * Math.cos(ang), y: sy + L1 * Math.sin(ang) }));
  const score = (c) => c.y + side * c.x * 0.6;
  const e = score(cands[0]) >= score(cands[1]) ? cands[0] : cands[1];
  return { e, h: { x: sx + dx, y: sy + dy } };
}

function seg(p, c, a, b, size, from = 0) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 3) + 1;
  const half = size / 2;
  for (let i = Math.ceil(from * n); i <= n; i++) {
    const t = i / n;
    p(c, Math.round(a.x + (b.x - a.x) * t - half), Math.round(a.y + (b.y - a.y) * t - half), size, size);
  }
}

function drawArm(p, sh, arm) {
  const { e, h } = arm;
  // outline pass (skip the bit inside the shoulder so it doesn't scar the torso)
  seg(p, "k", sh, e, 4, 0.45);
  seg(p, "k", e, h, 4);
  p("k", Math.round(h.x) - 2, Math.round(h.y) - 2, 4, 4);
  // sleeve + cuff + hand (polo: short sleeve, bare forearm)
  seg(p, "shirt", sh, e, 2);
  if (p.short) {
    seg(p, "skin", e, h, 2);
    p("shirtSh", Math.round(e.x) - 1, Math.round(e.y) - 1, 2, 1);
  } else {
    seg(p, "shirt", e, h, 2);
    const cx = Math.round(e.x + (h.x - e.x) * 0.78) - 1, cy = Math.round(e.y + (h.y - e.y) * 0.78) - 1;
    p("shirtHi", cx, cy, 2, 2);
    if (p.plaid) p("plaidA", Math.round((sh.x + e.x) / 2), Math.round((sh.y + e.y) / 2), 1, 1);
  }
  p("skin", Math.round(h.x) - 1, Math.round(h.y) - 1, 2, 2);
}

const LEGS = {
  stand: [[6, 29, 5, 5, 6, 34], [13, 29, 5, 5, 13, 34]],
  stepA: [[5, 29, 5, 5, 4, 34], [14, 29, 5, 4, 15, 33]],
  stepB: [[7, 29, 5, 4, 8, 33], [12, 29, 5, 5, 12, 34]],
  hop:   [[6, 29, 5, 4, 6, 33], [13, 29, 5, 4, 13, 33]],
  sideA: [[7, 29, 5, 5, 8, 34], [12, 29, 5, 4, 14, 33]],
  sideB: [[11, 29, 5, 5, 12, 34], [8, 29, 5, 4, 7, 33]],
  side:  [[8, 29, 5, 5, 9, 34], [11, 29, 5, 5, 12, 34]],
};

const EXPR = {
  neutral:   { brow: "flat", eyes: "normal", mouth: "closed" },
  explain:   { brow: "flat", eyes: "normal", mouth: "closed" },
  happy:     { brow: "flat", eyes: "squint", mouth: "smile", blush: true },
  excited:   { brow: "flat", raise: 1, eyes: "wide", mouth: "grin", blush: true },
  thinking:  { brow: "one", eyes: "up", mouth: "purse", look: 1 },
  surprised: { brow: "flat", raise: 1, eyes: "wide", mouth: "oh" },
  sad:       { brow: "sad", eyes: "down", mouth: "frown" },
  reading:   { brow: "flat", eyes: "down", mouth: "closed" },
  smug:      { brow: "oneR", eyes: "lid", mouth: "smirk" },
  shock:     { brow: "flat", raise: 2, eyes: "wide", mouth: "drop" },
};

/**
 * Draw Chris into the offscreen buffer.
 * o: { view: front|q|side, flip, legs, expr, mouthOpen, blink, emph, lean, headDx, headDy,
 *      hands: {L:{x,y}, R:{x,y}}, slump, sweat, remote }
 */
function drawChris(ctx, o) {
  const fit = o.outfit || { pal: {}, pattern: "solid", glasses: false };
  const p = painter(ctx, o.flip, fit.pal);
  p.short = fit.pattern === "polo"; p.plaid = fit.pattern === "plaid";
  const v = o.view;
  const f = v === "front" ? 0 : v === "q" ? 1 : 2;  // features shift toward the facing side
  const lx = o.lean | 0, hy = (o.slump ? 1 : 0);
  const hdx = lx + (o.headDx | 0), hdy = hy + (o.headDy | 0);

  // legs + shoes
  const legs = v === "side" && (o.legs === "stand" || !o.legs) ? "side" : (o.legs || "stand");
  for (const [x, y, w, h, sx, sy] of LEGS[legs]) {
    box(p, "jeans", x, y, w, h);
    p("jeansSh", x + w - 1, y, 1, h);
    box(p, "shoe", sx, sy, 6, 2);
  }

  // shoulders / torso geometry per view
  const T = v === "front" ? { x: 6, w: 12, pl: 12, sL: { x: 6, y: 19 }, sR: { x: 17, y: 19 } }
          : v === "q"     ? { x: 7, w: 10, pl: 14, sL: { x: 8, y: 19 }, sR: { x: 16, y: 19 } }
          :                 { x: 8, w: 8,  pl: 15, sL: { x: 11, y: 19 }, sR: { x: 13, y: 19 } };
  const sL = { x: T.sL.x + lx, y: T.sL.y + hy }, sR = { x: T.sR.x + lx, y: T.sR.y + hy };
  const armL = ik(sL.x, sL.y, o.hands.L.x + lx, o.hands.L.y, -1);
  const armR = ik(sR.x, sR.y, o.hands.R.x + lx, o.hands.R.y, 1);

  // the far arm goes behind the body in 3/4 and side views
  if (v !== "front") drawArm(p, sL, armL);

  // torso: chambray shirt
  const ty = 18 + hy;
  box(p, "shirt", T.x + lx, ty, T.w, 10 - hy);
  p("shirtSh", T.x + lx + T.w - 3, ty, 3, 10 - hy);
  p("shirtHi", T.x + lx, ty, 1, 10 - hy);
  if (fit.pattern === "plaid") {
    for (let x = T.x + 1; x < T.x + T.w; x += 3) p("plaidA", x + lx, ty, 1, 10 - hy);
    for (let y = ty + 1; y < 28; y += 3) p("plaidB", T.x + lx, y, T.w, 1);
    for (let x = T.x + 2; x < T.x + T.w; x += 6) p("plaidC", x + lx, ty + 2, 1, 1);
  }
  const cx = v === "front" ? 8 : v === "q" ? 10 : 12;
  if (fit.pattern === "polo") {
    p("shirtSh", T.pl + lx, ty + 1, 1, 4);
    for (const by of [19, 21]) p("button", T.pl + lx, by + hy, 1, 1);
    p("belt", T.x, 28, T.w, 1);
    // soft knit collar lying flat
    p("shirtHi", cx - 1 + lx, 17 + hy, 4, 1); p("shirtHi", cx + 5 + lx, 17 + hy, 4, 1);
    p("shirtSh", cx + lx, 18 + hy, 2, 1); p("shirtSh", cx + 6 + lx, 18 + hy, 2, 1);
    p("skinSh", cx + 3 + lx, 17 + hy, 2, 2);
  } else {
    p("shirtSh", T.pl + lx, ty + 1, 1, 9 - hy);
    for (const by of [20, 23, 26]) if (by + hy < 28) p("button", T.pl + lx, by + hy, 1, 1);
    if (v !== "side") p("shirtSh", T.x + lx + 1, ty + 3, 3, 1);       // pocket flap
    p("belt", T.x, 28, T.w, 1);
    // collar + white tee
    p("shirtHi", cx + lx, 17 + hy, 3, 2); p("shirtHi", cx + 5 + lx, 17 + hy, 3, 2);
    p("tee", cx + 3 + lx, 17 + hy, 2, 2);
  }

  if (v === "front") drawArm(p, sL, armL);
  drawArm(p, sR, armR);
  if (o.remote) {
    const h = armR.h;
    p("k", Math.round(h.x) - 1, Math.round(h.y) - 2, 3, 1);
    p("remote", Math.round(h.x), Math.round(h.y) - 2, 2, 1);
  }

  drawHead(p, f, v, hdx, hdy, { ...o, glasses: o.glassesPos || (fit.glasses ? "head" : null) });

  // a hand raised in front of the face/head (beard stroke, head scratch, sip) sits over the head
  if (o.handOverFace) {
    const h = armR.h;
    if (o.handOverFace === "arm") { seg(p, "k", armR.e, h, 4); seg(p, "shirt", armR.e, h, 2); }
    p("k", Math.round(h.x) - 2, Math.round(h.y) - 2, 4, 4);
    p("skin", Math.round(h.x) - 1, Math.round(h.y) - 1, 2, 2);
    p("skinSh", Math.round(h.x) - 1, Math.round(h.y), 2, 1);
  }
  if (o.mug) {
    const h = armR.h, x = Math.round(h.x), y = Math.round(h.y);
    p("k", x - 2, y - 4, 5, 6); p("#f4f1ea", x - 1, y - 3, 3, 4); p("#8c1515", x - 1, y - 2, 3, 1);
    p("k", x + 2, y - 3, 1, 3); p("#6b3f22", x - 1, y - 3, 3, 1);
    if (o.steam) { p("#ffffff88", x, y - 6 - (o.steam % 2), 1, 1); p("#ffffff66", x - 1, y - 8 + (o.steam % 2), 1, 1); }
  }
  if (o.fingers) {
    const h = o.fingers.side === "L" ? armL.h : armR.h, x = Math.round(h.x), y = Math.round(h.y);
    for (let i = 0; i < o.fingers.n; i++) { p("k", x - 2 + i * 2, y - 5, 3, 4); }
    for (let i = 0; i < o.fingers.n; i++) { p("skin", x - 1 + i * 2, y - 4, 1, 3); }
  }
  if (o.thumb) {
    const h = o.thumb === "L" ? armL.h : armR.h, x = Math.round(h.x), y = Math.round(h.y);
    p("k", x - 1, y - 5, 3, 4); p("skin", x, y - 4, 1, 3);
  }
  if (o.pointYou) { // foreshortened fist + finger aimed at the viewer
    const h = armR.h, x = Math.round(h.x), y = Math.round(h.y);
    p("k", x - 2, y - 2, 5, 5); p("skin", x - 1, y - 1, 3, 3); p("skinSh", x, y, 1, 1); p("k", x, y - 1, 1, 1);
  }
  if (o.watch) {
    const a = armL, x = Math.round(a.e.x + (a.h.x - a.e.x) * 0.72), y = Math.round(a.e.y + (a.h.y - a.e.y) * 0.72);
    p("k", x - 1, y - 1, 3, 3); p("#d8dbe6", x, y, 1, 1);
  }
  if (o.sweat) { p("sweat", 18 + hdx, 3 + hdy, 1, 2); p("sweat", 19 + hdx, 5 + hdy, 1, 1); }
  return { hand: armR.h };
}

function drawHead(p, f, v, dx, dy, o) {
  const e = EXPR[o.expr] || EXPR.neutral;
  const X = (x) => x + dx, Y = (y) => y + dy;
  // silhouette + skin
  p("k", X(8), Y(1), 8, 1); p("k", X(7), Y(2), 10, 1); p("k", X(6), Y(3), 12, 13);
  p("skin", X(7), Y(4), 10, 11);
  p("skinSh", X(16), Y(5), 1, 9);
  // ears: the far ear hides when turned
  p("k", X(5), Y(7), 1, 3); p("skinSh", X(6), Y(7), 1, 2);
  if (v === "front") { p("k", X(18), Y(7), 1, 3); p("skinSh", X(17), Y(7), 1, 2); }
  if (v === "side") { p("skinSh", X(9), Y(7), 2, 3); p("k", X(9), Y(7), 1, 3); }
  // hair: full on top, receding at the temples; more hair at the back when turned
  p("hair", X(8), Y(2), 8, 1); p("hair", X(7), Y(3), 10, 1);
  p("hair", X(9 + f), Y(4), 5, 1);
  p("hair", X(7), Y(4), 1, 3); p("hair", X(16), Y(4), 1, 3);
  if (f) { p("hair", X(7), Y(4), 1 + f, 4); p("hair", X(7), Y(8), 1, 1); }
  p("hairHi", X(9 + f), Y(2), 4, 1);
  // side view: nose and beard push past the outline
  if (v === "side") {
    p("k", X(18), Y(8), 1, 3); p("skin", X(17), Y(8), 1, 2); p("skinSh", X(17), Y(10), 1, 1);
    p("k", X(18), Y(12), 1, 4); p("beard", X(17), Y(12), 1, 3);
  }

  // ---- brows ----
  const pop = o.blink ? 0 : (o.pop || 0);
  const r = (e.raise || 0) + (o.emph ? 1 : 0) + Math.round(clamp(pop, 0, 1.4) * 2);
  const by = 6 - r;
  const lb = 8 + f, rb = 13 + f;
  const twoEyes = v !== "side";
  if (e.brow === "sad") {
    if (twoEyes) { p("hair", X(lb), Y(6), 2, 1); p("hair", X(lb + 2), Y(5), 1, 1); }
    p("hair", X(rb), Y(5), 1, 1); p("hair", X(rb + 1), Y(6), 2, 1);
  } else {
    const lr = e.brow === "one" ? 1 : 0, rr = e.brow === "oneR" ? 1 : 0;
    if (twoEyes) p("hair", X(lb), Y(by - lr), 3, 1);
    p("hair", X(rb), Y(by - rr), 3, 1);
  }

  // ---- eyes ----
  const look = (e.look || 0) + (o.look || 0);
  const eyeX = [9 + f + look, 13 + f + look].filter((_, i) => twoEyes || i === 1);
  for (const ex of eyeX) {
    if (pop > 0.22) { p("k", X(ex), Y(7), 2, 1); continue; } // sockets; the eyeballs are drawn last, on top
    if (o.blink) { p("skinSh", X(ex), Y(7), 2, 1); continue; }
    switch (e.eyes) {
      case "wide":   p("eye", X(ex), Y(6), 2, 2); p("white", X(ex), Y(6), 1, 1); break;
      case "squint": p("eye", X(ex), Y(7), 2, 1); p("cheek", X(ex), Y(8), 2, 1); break;
      case "up":     p("eye", X(ex), Y(6), 2, 1); p("skinSh", X(ex), Y(7), 2, 1); break;
      case "down":   p("skinSh", X(ex), Y(7), 2, 1); p("eye", X(ex), Y(8), 2, 1); break;
      case "lid":    p("hair", X(ex), Y(6), 2, 1); p("eye", X(ex), Y(7), 2, 1); break;
      default:       p("eye", X(ex), Y(7), 2, 1); p("skinSh", X(ex), Y(8), 2, 1);
    }
  }
  // nose + cheeks
  p("skinSh", X(12 + f), Y(8), 1, 2); p("skinSh", X(11 + f), Y(10), 2, 1);
  if (e.blush) { p("blush", X(8 + f), Y(9), 1, 1); p("blush", X(15 + f), Y(9), 1, 1); }
  else { p("cheek", X(8 + f), Y(9), 1, 1); p("cheek", X(15 + f), Y(9), 1, 1); }

  // ---- beard ----
  p("beard", X(7), Y(10), 2, 4); p("beard", X(15), Y(10), 2, 4);
  p("beard", X(7), Y(8), 1, 2); p("beard", X(16), Y(8), 1, 2);
  p("beard", X(7), Y(12), 10, 3);
  p("k", X(7), Y(16), 10, 1); p("beard", X(8), Y(15), 8, 1);
  p("k", X(8), Y(17), 8, 1); p("beardDk", X(9), Y(16), 6, 1);
  p("beardDk", X(7), Y(14), 1, 2); p("beardDk", X(16), Y(14), 1, 2);
  p("beard", X(9 + f), Y(11), 6, 1); p("beardDk", X(9 + f), Y(11), 1, 1); p("beardDk", X(14 + f), Y(11), 1, 1);
  p("beardGr", X(8), Y(13), 1, 1); p("beardGr", X(15), Y(12), 1, 1); p("beardGr", X(11 + f), Y(15), 1, 1);

  // ---- mouth (inside the beard) ----
  let m = e.mouth;
  if (o.mouthOpen && m !== "drop") m = m === "smile" || m === "grin" ? "grinOpen" : m === "oh" ? "oh" : o.mouthOpen === 2 ? "wide" : "open";
  const x0 = 10 + f;
  switch (m) {
    case "open":     p("mouth", X(x0), Y(12), 4, 2); p("teeth", X(x0 + 1), Y(12), 2, 1); break;
    case "smile":    p("teeth", X(x0), Y(12), 4, 1); p("mouth", X(x0 + 1), Y(13), 2, 1); break;
    case "grin":     p("mouth", X(x0 - 1), Y(12), 6, 2); p("teeth", X(x0), Y(12), 4, 1); break;
    case "grinOpen": p("mouth", X(x0 - 1), Y(12), 6, 3); p("teeth", X(x0), Y(12), 4, 1); p("tongue", X(x0 + 1), Y(14), 2, 1); break;
    case "oh":       p("mouth", X(x0 + 1), Y(12), 2, 2); break;
    case "wide":     p("mouth", X(x0), Y(12), 4, 3); p("teeth", X(x0), Y(12), 4, 1); p("tongue", X(x0 + 1), Y(14), 2, 1); break;
    case "drop":     p("k", X(x0 - 1), Y(12), 6, 6); p("mouth", X(x0), Y(12), 4, 5); p("teeth", X(x0), Y(12), 4, 1); p("tongue", X(x0 + 1), Y(15), 2, 2); break;
    case "frown":    p("mouth", X(x0 + 1), Y(12), 2, 1); p("mouth", X(x0), Y(13), 1, 1); p("mouth", X(x0 + 3), Y(13), 1, 1); break;
    case "smirk":    p("mouth", X(x0), Y(12), 3, 1); p("mouth", X(x0 + 3), Y(11), 1, 1); break;
    case "purse":    p("beardDk", X(x0 + 1), Y(12), 3, 1); p("mouth", X(x0 + 2), Y(12), 1, 1); break;
    default:         p("beardDk", X(x0), Y(12), 4, 1);
  }

  // ---- reading glasses: pushed up on his head, or down on his nose ----
  if (o.glasses === "head") {
    p("k", X(8), Y(3), 9, 1);
    p("k", X(9 + f), Y(2), 4, 2); p("#8fb2cf", X(10 + f), Y(2), 2, 1);
    if (twoEyes) { p("k", X(13 + f), Y(2), 4, 2); p("#8fb2cf", X(14 + f), Y(2), 2, 1); }
  } else if (o.glasses === "eyes") {
    for (const ex of eyeX) {
      p("k", X(ex - 1), Y(6), 4, 1); p("k", X(ex - 1), Y(8), 4, 1);
      p("k", X(ex - 1), Y(7), 1, 1); p("k", X(ex + 2), Y(7), 1, 1);
      p("#9fc3e0", X(ex + 1), Y(7), 1, 1);
    }
    if (!twoEyes) p("k", X(16), Y(7), 2, 1);
  }

  // ---- cartoon eye-pop: eyeballs spring out of the sockets on stalks ----
  if (pop > 0.22) {
    const n = pop > 0.75 ? 4 : 3, rise = Math.round(clamp(pop, 0, 1.6) * 3.2);
    const jx = o.jit ? (o.jit & 1 ? 1 : 0) : 0, jy = o.jit ? (o.jit & 2 ? 1 : 0) : 0;
    const cs = eyeX.map((ex, i) => ({ x: ex + 1 + (twoEyes ? (i ? 1 : -1) * (pop > 1 ? 1 : 0) : 0), y: 7 - rise }));
    if (rise >= 2) for (const c of cs) { p("k", X(c.x - 1), Y(c.y), 3, rise + 1); p("#e98b8b", X(c.x), Y(c.y), 1, rise + 1); }
    for (const c of cs) { const x = c.x - (n >> 1), y = c.y - (n >> 1); p("k", X(x - 1), Y(y), n + 2, n); p("k", X(x), Y(y - 1), n, n + 2); }
    for (const c of cs) {
      const x = c.x - (n >> 1), y = c.y - (n >> 1);
      p("white", X(x), Y(y), n, n);
      if (pop > 1.05) { p("#e05050", X(x), Y(y + n - 1), 1, 1); p("#e05050", X(x + n - 1), Y(y), 1, 1); } // bloodshot
      const ps = pop > 1.05 ? 1 : 2; // tiny pupils = full panic
      const lk = clamp(Math.round(look), -1, 1);
      p("eye", X(c.x - (ps >> 1) + lk + jx), Y(c.y - (ps >> 1) + jy), ps, ps);
    }
  }
}

// =====================================================================================
//  LOCATIONS — "a day at Stanford", one place per round, morning to midnight
// =====================================================================================
function newCanvas() { const c = document.createElement("canvas"); c.width = W; c.height = H; return [c, c.getContext("2d")]; }
function disc(ctx, col, cx, cy, rx, ry = rx) {
  for (let yy = -ry; yy <= ry; yy++) {
    const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (yy / ry) ** 2)));
    rect(ctx, col, cx - half, cy + yy, half * 2, 1);
  }
}
function bands(ctx, cols, y0, h) {
  // dithered vertical gradient
  cols.forEach((c, i) => rect(ctx, c, 0, y0 + i * h, W, h));
  for (let i = 1; i < cols.length; i++)
    for (let x = (i % 2) * 2; x < W; x += 4) rect(ctx, cols[i], x, y0 + i * h - 2, 2, 2);
}
function projectorStand(ctx, frame = ["#11131c", "#3d4460", "#262b3e", "#6a739a"], stand = "#2b2f3f") {
  const { x, y, w, h } = SCREEN;
  rect(ctx, stand, x + w / 2 - 2, y + h + 4, 4, GROUND - (y + h + 4));
  rect(ctx, stand, x + w / 2 - 18, GROUND - 3, 36, 3);
  rect(ctx, "#454b63", x + w / 2 - 2, y + h + 4, 1, GROUND - (y + h + 4));
  rect(ctx, frame[0], x - 5, y - 5, w + 10, h + 10);
  rect(ctx, frame[1], x - 4, y - 4, w + 8, h + 8);
  rect(ctx, frame[2], x - 3, y - 3, w + 6, h + 6);
  rect(ctx, frame[3], x - 4, y - 4, w + 8, 1);
  for (const [sx, sy] of [[x - 3, y - 3], [x + w + 1, y - 3], [x - 3, y + h + 1], [x + w + 1, y + h + 1]])
    rect(ctx, "#9aa3c7", sx, sy, 2, 2);
}
function cloud(ctx, x, y, s = 1, col = "#ffffff", shade = "#d4e9ff") {
  const blobs = [[0, 6, 30, 8], [6, 2, 12, 8], [16, 0, 12, 10], [24, 4, 10, 8]];
  for (const [dx, dy, w, h] of blobs) rect(ctx, col, Math.round(x + dx * s), Math.round(y + dy * s), Math.round(w * s), Math.round(h * s));
  rect(ctx, shade, x, Math.round(y + 12 * s), Math.round(34 * s), Math.round(2 * s));
}
function tree(ctx, x, base, r, leaf = "#4f7d3a", leafHi = "#6f9c48", leafDk = "#3b5f2c", trunk = "#5a4030") {
  rect(ctx, trunk, x - 2, base - r - 6, 4, r + 6);
  rect(ctx, "#3e2c20", x + 1, base - r - 6, 1, r + 6);
  disc(ctx, leafDk, x, base - r * 2 - 2, r + 2, r);
  disc(ctx, leaf, x - 1, base - r * 2 - 4, r, r - 2);
  disc(ctx, leafHi, x - 4, base - r * 2 - 7, Math.max(2, r - 6), Math.max(2, r - 7));
}
// tiny 3x5 pixel font for signage
const FONT = {
  A: "010101111101101", C: "111100100100111", D: "110101101101110", X: "101101010101101", E: "111100110100111", G: "111100101101111", H: "101101111101101",
  I: "111010010010111", M: "101111111101101", N: "111101101101101", O: "111101101101111", P: "111101111100100",
  R: "110101110101101", S: "111100111001111", T: "111010010010010", U: "101101101101111", " ": "000000000000000",
};
function text(ctx, str, x, y, col, s = 1) {
  for (const ch of str) {
    const g = FONT[ch] || FONT[" "];
    for (let i = 0; i < 15; i++) if (g[i] === "1") rect(ctx, col, x + (i % 3) * s, y + Math.floor(i / 3) * s, s, s);
    x += 4 * s;
  }
}

// ---------- tiny background people ----------
const LOOKS = [
  { skin: "#e9b58c", hair: "#2a1a12", shirt: "#8c1515", pants: "#2f3e5c", bag: "#1f2937" },
  { skin: "#c98d66", hair: "#151515", shirt: "#e8e2d0", pants: "#3a3a44", bag: "#8c1515" },
  { skin: "#8a5a3a", hair: "#151515", shirt: "#2f5a8a", pants: "#c9b48a", bag: "#3a4a2a" },
  { skin: "#f1c9a5", hair: "#d8b46a", shirt: "#4f7d3a", pants: "#2f3e5c", bag: "#c0a060" },
  { skin: "#e0aa80", hair: "#6a3a2a", shirt: "#6a4a7a", pants: "#222", bag: "#d8d8d8" },
  { skin: "#b47c56", hair: "#2a1a12", shirt: "#f0c040", pants: "#3b3f55", bag: "#8c1515" },
];
function tinyPerson(ctx, x, yb, ph, lk, dir = 1, run = false) {
  x = Math.round(x); yb = Math.round(yb);
  const step = Math.floor(ph) % 4;
  const bob = step % 2 ? -1 : 0;
  // legs
  const spread = run ? [0, 2, 0, 2][step] : [0, 1, 0, 1][step];
  rect(ctx, lk.pants, x + 2 - spread, yb - 5, 1, 5); rect(ctx, lk.pants, x + 4 + spread, yb - 5, 1, 5);
  rect(ctx, "#1a1020", x + 1 - spread, yb - 1, 2, 1); rect(ctx, "#1a1020", x + 4 + spread, yb - 1, 2, 1);
  // body, arm swing, backpack
  rect(ctx, lk.shirt, x + 1, yb - 11 + bob, 5, 6);
  const sw = [0, 1, 0, -1][step] * (run ? 2 : 1);
  rect(ctx, lk.skin, x + 3 + sw, yb - 7 + bob, 1, 2);
  if (!run) rect(ctx, lk.bag, dir > 0 ? x : x + 5, yb - 10 + bob, 2, 4);
  // head
  rect(ctx, lk.skin, x + 2, yb - 14 + bob, 3, 3);
  rect(ctx, lk.hair, x + 2, yb - 15 + bob, 3, 1); rect(ctx, lk.hair, dir > 0 ? x + 2 : x + 4, yb - 14 + bob, 1, 2);
}
function bike(ctx, x, yb, ph, lk) {
  x = Math.round(x);
  const wheel = (cx) => {
    for (let a = 0; a < 12; a++) rect(ctx, "#1a1020", Math.round(cx + Math.cos(a / 12 * 6.283) * 3), Math.round(yb - 3 + Math.sin(a / 12 * 6.283) * 3), 1, 1);
    const sp = (ph / 2) % 3.14; rect(ctx, "#8a8d98", Math.round(cx + Math.cos(sp) * 2), Math.round(yb - 3 + Math.sin(sp) * 2), 1, 1);
  };
  wheel(x); wheel(x + 11);
  rect(ctx, "#8c1515", x + 1, yb - 5, 9, 1); rect(ctx, "#8c1515", x + 5, yb - 8, 1, 4); rect(ctx, "#1a1020", x + 9, yb - 9, 1, 5);
  const pd = Math.floor(ph / 3) % 2;
  rect(ctx, lk.pants, x + 5, yb - 9, 1, 4 + pd); rect(ctx, lk.pants, x + 6, yb - 9, 1, 4 - pd);
  rect(ctx, lk.shirt, x + 5, yb - 15, 4, 6); rect(ctx, lk.skin, x + 8, yb - 13, 2, 1);
  rect(ctx, lk.skin, x + 6, yb - 18, 3, 3); rect(ctx, "#2f5a8a", x + 6, yb - 19, 3, 1); // helmet
}
function pigeon(ctx, pg, t) {
  const x = Math.round(pg.x), y = Math.round(pg.y);
  if (pg.fly) {
    const f = Math.floor(t / 4) % 2;
    rect(ctx, "#8a8d98", x, y, 4, 2); rect(ctx, "#5d6170", x + (pg.v > 0 ? 4 : -1), y - 1, 1, 1);
    rect(ctx, "#a6a9b4", x + 1, y - (f ? 2 : -1), 2, 1);
    return;
  }
  const peck = pg.peck > 0 && Math.floor(pg.peck / 5) % 2;
  rect(ctx, "#8a8d98", x, y, 4, 3); rect(ctx, "#6f7380", x, y + 2, 4, 1);
  const hx = pg.v > 0 ? x + 3 : x - 1;
  rect(ctx, "#5d6170", hx, y - 1 + (peck ? 2 : 0), 2, 2); rect(ctx, "#4f8a6a", hx, y + 1 + (peck ? 1 : 0), 1, 1);
  rect(ctx, "#c26a3a", x + 1, y + 3, 1, 1); rect(ctx, "#c26a3a", x + 2, y + 3, 1, 1);
}

// ---------------- 1. Main Quad, morning ----------------
function hooverDay(ctx, x) {
  const c = "#b4c5e6", d = "#9fb2d9";
  rect(ctx, c, x, 60, 16, 92); rect(ctx, d, x + 12, 60, 4, 92);
  rect(ctx, c, x - 2, 56, 20, 6); rect(ctx, c, x + 2, 46, 12, 10);
  for (let i = 0; i < 3; i++) rect(ctx, d, x + 4 + i * 3, 48, 1, 6);
  rect(ctx, "#c99a3c", x + 4, 38, 8, 8); rect(ctx, "#c99a3c", x + 6, 34, 4, 4); rect(ctx, "#c99a3c", x + 7, 31, 2, 3);
  for (let y = 66; y < 140; y += 10) rect(ctx, d, x + 5, y, 2, 6), rect(ctx, d, x + 9, y, 2, 6);
}
function quadBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#8cc6f2", "#97cdf5", "#a4d5f7", "#b4ddf9", "#c6e6fb", "#d9eefb"], 0, 18);
  rect(ctx, "#d9eefb", 0, 108, W, 60);
  hooverDay(ctx, 34);
  ctx.fillStyle = "#9ccf9a";
  for (let x = 0; x < W; x++) { const g = 6 + Math.round(4 * Math.sin(x / 23) + 3 * Math.sin(x / 9)); ctx.fillRect(x, 96 - g, 1, g + 4); }
  const top = 104;
  rect(ctx, "#a8452f", 0, top - 8, W, 4); rect(ctx, "#c4583c", 0, top - 4, W, 3);
  for (let x = 0; x < W; x += 6) rect(ctx, "#8e3523", x, top - 8, 1, 7);
  rect(ctx, "#ebcf9c", 0, top - 1, W, GROUND - top + 1); rect(ctx, "#d6b37a", 0, top - 1, W, 2);
  for (let x = -6; x < W; x += 26) {
    const ax = x + 6, aw = 16;
    rect(ctx, "#7d5a3a", ax, top + 12, aw, GROUND - top - 12);
    rect(ctx, "#7d5a3a", ax + 2, top + 9, aw - 4, 3); rect(ctx, "#7d5a3a", ax + 4, top + 7, aw - 8, 2);
    rect(ctx, "#5f4128", ax + 2, top + 14, aw - 4, GROUND - top - 14);
    rect(ctx, "#f6e2b8", ax + 4, top + 5, aw - 8, 1);
    rect(ctx, "#dcbc86", x + 22, top + 6, 4, GROUND - top - 6); rect(ctx, "#f6e2b8", x + 22, top + 6, 1, GROUND - top - 6);
  }
  // morning sun slanting across the arcade
  for (let x = -6; x < W; x += 26) rect(ctx, "rgba(255,236,190,0.18)", x + 9, 132, 10, GROUND - 132);
  rect(ctx, "#d9a866", 0, GROUND, W, H - GROUND); rect(ctx, "#f0c98a", 0, GROUND, W, 2); rect(ctx, "#5c3b1c", 0, GROUND + 2, W, 1);
  for (let row = 0; row < 3; row++) {
    const y = GROUND + 3 + row * 8;
    rect(ctx, "#b5813f", 0, y + 7, W, 1);
    for (let x = (row % 2) * 8; x < W; x += 16) { rect(ctx, "#b5813f", x, y, 1, 7); rect(ctx, "#e8bd7c", x + 1, y, 14, 1); }
  }
  return c;
}

// ---------------- 2. White Plaza + The Claw, midday ----------------
const CLAW_ARMS = [ // base dx, height, spread (+out / -in), hook direction
  [-6, 50, -26, 1], [-3, 64, -12, 1], [1, 72, 4, -1], [4, 60, 18, -1], [7, 46, 28, -1],
];
function clawTips(cx, base) {
  return CLAW_ARMS.map(([dx, h, spread, hook]) => {
    const pts = [], x0 = cx + dx, y0 = base, x2 = cx + dx + spread, y2 = base - h;
    const x1 = x0 + spread * 0.15, y1 = base - h * 0.75;          // bezier control: rise first, then sweep out
    for (let i = 0; i <= 28; i++) {
      const t = i / 28, u = 1 - t;
      pts.push({ x: u * u * x0 + 2 * u * t * x1 + t * t * x2, y: u * u * y0 + 2 * u * t * y1 + t * t * y2, t, w: 6 - 4.6 * t });
    }
    for (let i = 1; i <= 7; i++) pts.push({ x: x2 + hook * i * 0.9, y: y2 + i * i * 0.18 - i * 0.4, t: 1, w: 1.4 }); // hooked tip
    return pts;
  });
}
function clawBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#5fa8ee", "#6fb3f1", "#80bdf4", "#93c8f6", "#a7d3f8", "#bcdffa"], 0, 18);
  rect(ctx, "#bcdffa", 0, 108, W, 40);
  // Tresidder Union: long, low, modern; bookstore block behind
  rect(ctx, "#c9b79a", 0, 70, W, 70); rect(ctx, "#e2d2b2", 0, 70, W, 2); rect(ctx, "#8e7c62", 0, 76, W, 2);
  for (let x = 4; x < W; x += 22) {
    rect(ctx, "#3d5a74", x, 82, 16, 14); rect(ctx, "#6f93b2", x + 1, 83, 5, 2); rect(ctx, "#2b4258", x, 95, 16, 1);
    rect(ctx, "#3d5a74", x, 104, 16, 26); rect(ctx, "#7fa3c0", x + 2, 106, 3, 10); rect(ctx, "#2b4258", x, 116, 16, 1);
  }
  rect(ctx, "#8c1515", 96, 64, 64, 6); text(ctx, "TRESIDDER", 100, 65, "#ffffff", 1);
  rect(ctx, "#a2905f", 0, 138, W, 4);
  // sycamores
  tree(ctx, 150, 134, 12); tree(ctx, 108, 132, 9, "#5a8a42", "#7aa850", "#45703a");
  // bike rack with a few parked bikes
  rect(ctx, "#6a6e78", 70, 146, 112, 1);
  for (const [bx, col] of [[74, "#8c1515"], [96, "#2f5a8a"], [120, "#4f7d3a"], [146, "#e8e2d0"], [166, "#8c1515"]]) {
    for (const wx of [bx, bx + 9]) { disc(ctx, "#23242c", wx, 143, 3, 3); disc(ctx, "#e6e0d4", wx, 143, 1, 1); }
    rect(ctx, col, bx + 1, 139, 8, 1); rect(ctx, col, bx + 4, 139, 1, 4); rect(ctx, "#23242c", bx + 8, 136, 1, 4); rect(ctx, "#23242c", bx + 7, 136, 3, 1);
    rect(ctx, "#23242c", bx + 3, 138, 3, 1);
  }
  // White Plaza paving
  rect(ctx, "#e6e0d4", 0, GROUND - 2, W, H - GROUND + 2); rect(ctx, "#f6f2ea", 0, GROUND - 2, W, 1);
  for (let y = GROUND + 2; y < H; y += 6) rect(ctx, "#cfc7b6", 0, y, W, 1);
  for (let x = 0; x < W; x += 12) rect(ctx, "#d6cfbf", x, GROUND, 1, H - GROUND);
  // fountain pool + the bronze claw
  const cx = 34, base = 132;
  disc(ctx, "#8f8a80", cx, 140, 34, 8); disc(ctx, "#b5afa2", cx, 139, 32, 7); disc(ctx, "#3e86b8", cx, 139, 29, 5); disc(ctx, "#5aa2d0", cx - 6, 138, 14, 2);
  rect(ctx, "#4a3420", cx - 12, base - 2, 24, 6);
  const arms = clawTips(cx, base);
  for (const arm of arms) for (const pt of arm) { const w = Math.round(pt.w) + 2; rect(ctx, "#20160e", Math.round(pt.x - w / 2), Math.round(pt.y - w / 2), w, w); }
  for (const arm of arms) for (const pt of arm) {
    const w = Math.max(1, Math.round(pt.w)), x = Math.round(pt.x - w / 2), y = Math.round(pt.y - w / 2);
    rect(ctx, "#5a3e22", x, y, w, w);
    rect(ctx, "#9a7442", x, y, 1, w);                                      // sun-lit edge
    if (w > 2 && pt.t > 0.25 && pt.t < 0.6) rect(ctx, "#4f7a62", x + w - 1, y, 1, 1); // a touch of patina
  }
  return c;
}

// ---------------- 3. Gates Computer Science, afternoon ----------------
function gatesBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#78b0e6", "#88bae8", "#9ac4ea", "#aecfe9", "#c3d9e6", "#d8e2df"], 0, 16);
  rect(ctx, "#d8e2df", 0, 96, W, 50);
  // the building: tan stone, deep window grid, flat roof slab
  const top = 30;
  rect(ctx, "#6e6656", 0, top - 4, W, 5); rect(ctx, "#8e8572", 0, top - 4, W, 1);
  rect(ctx, "#d8c6a4", 0, top + 1, W, GROUND - top);
  for (let y = top + 8; y < 132; y += 20) {
    rect(ctx, "#c2ae8a", 0, y - 2, W, 2);
    for (let x = 4; x < W; x += 14) {
      rect(ctx, "#7c6a4e", x - 1, y, 12, 14); rect(ctx, "#3d5068", x, y + 1, 10, 12);
      rect(ctx, "#6d88a6", x + 1, y + 2, 3, 1); rect(ctx, "#6d88a6", x + 1, y + 3, 2, 1); rect(ctx, "#2c3a4e", x, y + 7, 10, 1);
    }
  }
  // GATES band over the entrance
  rect(ctx, "#b39d78", 4, 34, 74, 11); rect(ctx, "#e9dcc0", 4, 34, 74, 1);
  text(ctx, "GATES", 9, 36, "#4a3a28", 2); text(ctx, "CS", 54, 36, "#8c1515", 2);
  // glass entrance
  rect(ctx, "#5d4c34", 18, 118, 40, 32); rect(ctx, "#4c6a88", 20, 120, 36, 30);
  for (let x = 20; x < 56; x += 9) rect(ctx, "#2c3a4e", x, 120, 1, 30);
  rect(ctx, "#9fc2dc", 22, 122, 4, 12);
  // trees + planter
  tree(ctx, 98, 140, 13, "#4f7d3a", "#6f9c48", "#3b5f2c");
  tree(ctx, 150, 138, 10, "#5a8a42", "#7aa850", "#45703a");
  rect(ctx, "#8e8572", 84, 140, 80, 4);
  // walkway
  rect(ctx, "#cdbf9f", 0, GROUND, W, H - GROUND); rect(ctx, "#e6dabd", 0, GROUND, W, 2);
  for (let x = 0; x < W; x += 20) rect(ctx, "#b6a888", x, GROUND + 2, 1, H - GROUND);
  rect(ctx, "#6f9c48", 0, GROUND + 16, W, H - GROUND - 16); for (let x = 0; x < W; x += 3) rect(ctx, "#5a8a42", x, GROUND + 16 + (x % 2), 1, 2);
  // bench (a student sits here, drawn live)
  rect(ctx, "#5a4030", 6, 141, 36, 3); rect(ctx, "#3e2c20", 8, 144, 2, 6); rect(ctx, "#3e2c20", 38, 144, 2, 6); rect(ctx, "#5a4030", 6, 134, 36, 2);
  return c;
}

// ---------------- 4. Inside Hewlett 200 ----------------
function hewlettBg() {
  const [c, ctx] = newCanvas();
  // ceiling: recessed lights in a dark acoustic grid
  rect(ctx, "#1d1720", 0, 0, W, 16);
  for (let x = 0; x < W; x += 24) rect(ctx, "#272029", x, 0, 1, 16);
  for (let x = 8; x < W; x += 48) { rect(ctx, "#fff1c4", x, 6, 14, 2); rect(ctx, "#c9b78a", x, 8, 14, 1); }
  rect(ctx, "#120d14", 0, 15, W, 2);
  // walls: fabric acoustic panels between wood fins
  rect(ctx, "#4a3a3c", 0, 17, W, 123);
  for (let x = 0; x < W; x += 22) {
    rect(ctx, "#5a4446", x + 2, 22, 18, 74); rect(ctx, "#634d4f", x + 3, 23, 16, 1);
    rect(ctx, "#8a5a36", x, 17, 2, 123); rect(ctx, "#b07a4a", x, 17, 1, 123);
  }
  // warm wall-washer light pools under each ceiling light
  for (let x = 8; x < W; x += 48)
    for (let i = 0; i < 9; i++) rect(ctx, `rgba(255,214,150,${0.07 - i * 0.007})`, x - 10 - i * 3, 17 + i * 9, 34 + i * 6, 9);
  // wood wainscot + sliding boards on the left
  rect(ctx, "#7a4e30", 0, 98, W, 42); rect(ctx, "#a06c45", 0, 98, W, 2);
  for (let x = 0; x < W; x += 12) rect(ctx, "#6a4228", x, 100, 1, 40);
  rect(ctx, "#2c2a2e", 4, 30, 60, 46); rect(ctx, "#eef1f2", 6, 32, 56, 42); rect(ctx, "#dfe4e6", 6, 32, 56, 2);
  const ink = ["#2a50a8", "#2a50a8", "#b02a2a", "#2a2a2a"], R = rng(7);
  for (const [gx, gy, col] of [[10, 38, 0], [10, 48, 1], [10, 58, 2], [30, 66, 3]]) {
    let x = gx;
    for (let k = 0; k < 5 + Math.floor(R() * 5) && x < 58; k++) {
      const w = 2 + Math.floor(R() * 3), hh = 1 + Math.floor(R() * 4);
      rect(ctx, ink[col], x, gy + 4 - hh, 1, hh); rect(ctx, ink[col], x, gy + 4 - hh, w, 1); x += w + 1;
    }
  }
  rect(ctx, "#2a2a2a", 10, 54, 40, 1);
  rect(ctx, "#8a8a90", 4, 76, 60, 2); rect(ctx, "#2a50a8", 14, 75, 4, 1); rect(ctx, "#b02a2a", 20, 75, 4, 1);
  // EXIT sign
  rect(ctx, "#1a1a1a", 70, 22, 18, 8); rect(ctx, "#ff4a3a", 71, 23, 16, 6);
  text(ctx, "EXIT", 72, 24, "#ffe8e0", 1);
  // screen hangs from cables
  const { x, y, w } = SCREEN;
  rect(ctx, "#111", x + 20, 0, 1, y - 8); rect(ctx, "#111", x + w - 21, 0, 1, y - 8);
  // stage
  rect(ctx, "#6b4a32", 0, 140, W, 10);
  for (let yy = 141; yy < 150; yy += 3) rect(ctx, "#7c573b", 0, yy, W, 1);
  rect(ctx, "#a07850", 0, 140, W, 1);
  rect(ctx, "#2e1e14", 0, GROUND, W, 3);
  // lectern
  rect(ctx, "#2a1a10", 20, 106, 30, 44); rect(ctx, "#8a5a36", 21, 108, 28, 41);
  rect(ctx, "#6e4528", 21, 120, 28, 1); rect(ctx, "#a06c45", 21, 108, 28, 2);
  rect(ctx, "#2a1a10", 17, 102, 36, 6); rect(ctx, "#9a6a42", 18, 103, 34, 4);
  rect(ctx, "#8c1515", 30, 125, 10, 12); text(ctx, "S", 34, 128, "#ffffff", 1);
  rect(ctx, "#1a1a1a", 44, 92, 1, 10); rect(ctx, "#1a1a1a", 42, 91, 3, 2);
  rect(ctx, "#30343f", 24, 98, 14, 5); rect(ctx, "#9fd0ff", 25, 99, 12, 3);
  // the hall floor below the stage (seating is drawn live, in front)
  rect(ctx, "#1c1418", 0, GROUND + 3, W, H - GROUND - 3);
  return c;
}
function hallScreen(ctx) {
  const { x, y, w, h } = SCREEN;
  rect(ctx, "#0c0c10", x - 8, y - 9, w + 16, 5); rect(ctx, "#3a3a44", x - 8, y - 9, w + 16, 1);
  rect(ctx, "#0c0c10", x - 3, y - 3, w + 6, h + 6);
  rect(ctx, "#2a2a32", x - 2, y - 2, w + 4, h + 4);
  rect(ctx, "#0c0c10", x + w / 2 - 6, y + h + 3, 12, 3);
}
// tiered seating: three rows stepping down toward the stage (front row highest + smallest)
function makeHall() {
  const R = rng(42);
  const hairs = ["#2a1a12", "#4a2e1f", "#151515", "#8a5a2a", "#d8b46a", "#6a3a2a", "#a33a2a", "#3b3f55", "#c9c9c9"];
  const shirts = ["#3a4a6a", "#5a5a5a", "#8c1515", "#2f5a3a", "#6a4a7a", "#c0a060", "#2a6a8a", "#e8e2d0"];
  const rows = [
    { y: 151, desk: 156, sx: 0.85, gap: 17, off: 4 },   // front row (furthest from us)
    { y: 157, desk: 164, sx: 1.05, gap: 21, off: 12 },
    { y: 164, desk: 173, sx: 1.3, gap: 26, off: 2 },    // back row (closest)
  ];
  const people = [];
  rows.forEach((row, ri) => {
    for (let x = row.off; x < W - 6; x += row.gap + Math.floor(R() * 5)) {
      if (R() < 0.12) continue; // empty seat
      people.push({
        row: ri, x, y: row.y, s: row.sx, hair: hairs[Math.floor(R() * hairs.length)],
        shirt: shirts[Math.floor(R() * shirts.length)], hood: R() < 0.15,
        laptop: R() < 0.45, act: "still", actT: Math.floor(R() * 400), ph: R() * 100,
      });
    }
  });
  return { rows, people };
}
function drawHall(ctx, hall, t) {
  // far rows first; each row = riser, desk + laptop lids beyond the heads, students, then seat backs
  hall.rows.forEach((row, ri) => {
    const sh = Math.round(10 * row.sx);
    rect(ctx, ["#2a1e22", "#231a1e", "#1d1519"][ri], 0, row.y - 2, W, H - row.y + 2);
    rect(ctx, "#3a2a2e", 0, row.y - 2, W, 1);
    // desk counter at chest height beyond the students
    rect(ctx, "#5e4128", 0, row.y + 3, W, 1); rect(ctx, "#8a6440", 0, row.y + 4, W, 2);
    for (const p of hall.people) if (p.row === ri && p.laptop) {
      const lw = Math.round(9 * p.s), lx = Math.round(p.x + 10 * p.s);
      rect(ctx, "rgba(170,215,255,0.16)", lx - 2, row.y - 3, lw + 4, 3);
      rect(ctx, "#b8bcc6", lx, row.y - 1, lw, 5); rect(ctx, "#d8dce4", lx, row.y - 1, lw, 1);
      rect(ctx, (t + p.ph * 7) % 240 < 120 ? "#ffffff" : "#f2f2f2", lx + (lw >> 1), row.y + 1, 1, 1);
    }
    for (const p of hall.people) if (p.row === ri) drawStudent(ctx, p, t);
    // upholstered seat backs in front of this row
    const sy = row.y + sh + 1;
    rect(ctx, "#140c10", 0, sy - 1, W, 1); rect(ctx, "#6a1d24", 0, sy, W, 4); rect(ctx, "#86303a", 0, sy, W, 1);
    for (let x = row.off; x < W; x += row.gap) rect(ctx, "#3e1016", x - 2, sy, 1, 4);
    // aisles with amber step lights
    for (const ax of [112, 262]) {
      rect(ctx, "#2c2428", ax, row.y - 2, 10 + ri * 2, sy + 4 - row.y + 2);
      rect(ctx, (t >> 4) % 7 === ri ? "#ffd27a" : "#ffb84a", ax + 4, sy + 2, 2, 1);
    }
  });
}
function drawStudent(ctx, p, t) {
  if (--p.actT <= 0) {
    const r = Math.random();
    p.act = r < 0.08 ? "hand" : r < 0.2 ? "yawn" : r < 0.42 ? "nod" : r < 0.6 && p.laptop ? "type" : r < 0.7 ? "turn" : "still";
    p.actT = p.act === "hand" ? 150 : p.act === "still" ? 120 + Math.random() * 200 : 80 + Math.random() * 90;
  }
  const s = p.s, x = Math.round(p.x), y = p.y;
  const w = Math.round(10 * s), h = Math.round(10 * s);
  const nod = p.act === "nod" && Math.floor(t / 14) % 2 ? 1 : 0;
  const tilt = p.act === "yawn" ? 1 : p.act === "turn" ? (p.ph > 50 ? 1 : -1) : 0;
  // shoulders (the seat back in front hides the rest)
  rect(ctx, "#0e0a0e", x - 3, y + h - 3, w + 6, 5);
  rect(ctx, p.hood ? "#8c1515" : p.shirt, x - 2, y + h - 2, w + 4, 4);
  if (p.hood) rect(ctx, "#5e0d0d", x, y + h - 3, w, 2);
  // arms: raised hand / typing
  if (p.act === "hand") { rect(ctx, p.shirt, x + w + 1, y - 6, 3, h + 4); rect(ctx, "#e9b58c", x + w + 1, y - 9, 3, 3); }
  if (p.act === "type") { const k = Math.floor(t / 5) % 2; rect(ctx, p.shirt, x + w + 1, y + h - 1 + k, 2, 2); rect(ctx, p.shirt, x - 3, y + h - k, 2, 2); }
  // head from behind
  const hx = x + tilt, hy = y + nod;
  for (let r = 0; r < h; r++) {
    const k = (r - h / 2 + 0.5) / (h / 2);
    const half = Math.round((w / 2) * Math.sqrt(Math.max(0, 1 - k * k)));
    rect(ctx, "#0e0a0e", hx + w / 2 - half - 1, hy + r, half * 2 + 2, 1);
    rect(ctx, p.hair, hx + w / 2 - half, hy + r, half * 2, 1);
  }
  rect(ctx, "rgba(255,230,190,0.28)", hx + w / 2 - 2, hy + 1, 3, 1);
  if (p.act === "yawn") rect(ctx, "#e9b58c", hx + w - 1, hy + h - 3, 2, 2); // a hand over a yawn
}

// ---------------- 5. The Dish, golden hour ----------------
function dishBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#6f9fd4", "#86acd6", "#a3b8d2", "#c4c3c6", "#e3c9a8", "#f2c98a", "#f8d494"], 0, 16);
  rect(ctx, "#f8d494", 0, 112, W, 40);
  // far hills
  ctx.fillStyle = "#c9a768";
  for (let x = 0; x < W; x++) { const g = 22 + Math.round(8 * Math.sin(x / 41) + 5 * Math.sin(x / 17 + 1)); ctx.fillRect(x, 112 - g, 1, g + 40); }
  ctx.fillStyle = "#d9a24c";
  for (let x = 0; x < W; x++) { const g = 14 + Math.round(10 * Math.sin(x / 57 + 2) + 4 * Math.sin(x / 13)); ctx.fillRect(x, 130 - g, 1, g + 30); }
  // oaks on the hills
  for (const [ox, oy, r] of [[150, 112, 6], [172, 114, 4], [8, 118, 5], [372, 110, 6]]) {
    rect(ctx, "#4a3a22", ox, oy - 2, 2, 5); disc(ctx, "#4e5a2a", ox + 1, oy - 5, r + 1, r - 1); disc(ctx, "#66733a", ox, oy - 6, r - 1, r - 2);
  }
  // near hill + grass texture + trail
  ctx.fillStyle = "#c8923e";
  for (let x = 0; x < W; x++) { const g = 6 + Math.round(4 * Math.sin(x / 33)); ctx.fillRect(x, GROUND - 8 - g, 1, H); }
  const R = rng(5);
  for (let i = 0; i < 260; i++) rect(ctx, R() < 0.5 ? "#b47e32" : "#e0aa56", Math.floor(R() * W), GROUND - 10 + Math.floor(R() * 36), 1, 2);
  rect(ctx, "#e6c48a", 0, GROUND - 1, W, 5); rect(ctx, "#f2d6a2", 0, GROUND - 1, W, 1);
  // the Dish mount (the dish itself is drawn live: it slowly turns)
  const mx = 74;
  rect(ctx, "#d8d6cc", mx - 3, 70, 6, 46);
  for (let i = 0; i < 6; i++) { rect(ctx, "#9a9890", mx - 10 + i * 2, 116 - i * 7, 1, 7); rect(ctx, "#9a9890", mx + 9 - i * 2, 116 - i * 7, 1, 7); }
  rect(ctx, "#b8b6ac", mx - 14, 114, 28, 4); rect(ctx, "#8a887e", mx - 14, 118, 28, 2);
  return c;
}
function drawDish(ctx, t) {
  const cx = 74, cy = 50, R = 34;
  const az = Math.sin(t / 1300) * 0.55, el = 0.18 + Math.sin(t / 2100) * 0.1;
  const rx = Math.round(R * (0.45 + 0.4 * Math.cos(az))), ry = Math.round(R * (0.9 - el * 0.6));
  // back struts
  rect(ctx, "#a4a298", cx - 2, cy, 4, 24);
  // rim + bowl
  disc(ctx, "#8e8c84", cx, cy, rx + 2, ry + 2);
  disc(ctx, "#f1efe6", cx, cy, rx, ry);
  disc(ctx, "#d7d5cb", cx + Math.round(az * 8), cy + 2, Math.max(2, rx - 5), Math.max(2, ry - 5));
  disc(ctx, "#c4c2b8", cx + Math.round(az * 12), cy + 3, Math.max(2, rx - 13), Math.max(2, ry - 12));
  // golden-hour light on the rim
  for (let yy = -ry; yy <= ry; yy += 1) { const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (yy / ry) ** 2))); rect(ctx, "#ffd89a", cx + half - 2, cy + yy, 2, 1); }
  // feed horn on a tripod
  const fx = cx + Math.round(az * 26), fy = cy - Math.round(4 + el * 10);
  line(ctx, "#6e6c64", cx - rx + 6, cy, fx, fy); line(ctx, "#6e6c64", cx + rx - 6, cy, fx, fy); line(ctx, "#6e6c64", cx, cy + ry - 4, fx, fy);
  rect(ctx, "#4a4842", fx - 2, fy - 3, 5, 5); rect(ctx, "#8e8c84", fx - 1, fy - 2, 3, 2);
}

// ---------------- 6. Memorial Church, sunset ----------------
function palm(ctx, x, base, h, col) {
  let px = x;
  for (let y = base; y > base - h; y--) { px += Math.sin((base - y) / 14) * 0.25; rect(ctx, col, Math.round(px), y, 3, 1); }
  const tx = Math.round(px) + 1, ty = base - h;
  for (const [dx, dy] of [[-1, -0.25], [1, -0.25], [-1, 0.35], [1, 0.35], [-0.6, -0.8], [0.6, -0.8], [0, 0.6]]) {
    for (let i = 0; i < 16; i++) {
      const fx = Math.round(tx + dx * i), fy = Math.round(ty + dy * i + (i * i) / 40);
      rect(ctx, col, fx, fy, 2, 1);
      if (i % 3 === 1) rect(ctx, col, fx, fy + 1, 1, 2);
    }
  }
}
function memchuBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#3b2a5a", "#5b3266", "#83406c", "#b4526d", "#dc6c64", "#f08f5d", "#fbb065", "#ffd08a"], 0, 15);
  rect(ctx, "#ffd08a", 0, 120, W, 40);
  for (let r = 18; r > 0; r--) {
    const col = r > 14 ? "rgba(255,230,160,0.18)" : r > 11 ? "#ffe3a0" : "#fff3c8";
    for (let yy = -r; yy <= r; yy++) { const half = Math.round(Math.sqrt(r * r - yy * yy)); rect(ctx, col, 30 - half, 104 + yy, half * 2, 1); }
  }
  rect(ctx, "#b4587a", 0, 128, W, 22);
  for (let x = 0; x < W; x += 22) palm(ctx, x + 6, 132, 24 + (x % 3) * 4, "#9a4a70");
  const mx = 58, mw = 104, base = GROUND;
  const stone = "#e7a879", stoneSh = "#c07f5c", stoneHi = "#f7c99a";
  const mid = mx + mw / 2;
  for (let i = 0; i <= 18; i++) { const half = 6 + i * 2.6; rect(ctx, "#8a3b34", mid - half, 54 + i, half * 2, 1); rect(ctx, "#c45a48", mid - half, 54 + i, 2, 1); }
  rect(ctx, "#6e2c26", mx + 2, 72, mw - 4, 2);
  rect(ctx, stone, mx, 74, mw, base - 74);
  rect(ctx, stoneHi, mx, 74, mw, 1); rect(ctx, stoneSh, mx + mw - 6, 74, 6, base - 74);
  const gx = mx + 12, gw = mw - 24;
  for (let r = 0; r < 8; r++) {
    const inset = Math.round(gw / 2 - Math.sqrt(Math.max(0, (gw / 2) ** 2 - ((8 - r) * 5.5) ** 2)));
    rect(ctx, "#5a2a1a", gx + inset - 2, 77 + r, gw - inset * 2 + 4, 1);
    rect(ctx, "#e8b84a", gx + inset, 78 + r, gw - inset * 2, 1);
  }
  rect(ctx, "#5a2a1a", gx - 2, 85, gw + 4, 26); rect(ctx, "#e8b84a", gx, 85, gw, 24);
  for (let i = 0; i < 40; i++) rect(ctx, "#f4cd68", gx + ((i * 37) % gw), 80 + ((i * 13) % 28), 1, 1);
  rect(ctx, "#3a8a6a", gx, 104, gw, 5);
  const R = rng(9);
  for (let x = gx + 4, k = 0; x < gx + gw - 4; x += 9, k++) {
    const center = Math.abs(x - mid) < 6;
    const col = ["#2f6f8a", "#8c2a2a", "#f4f0e0", "#2f6f8a"][k % 4];
    const hgt = center ? 20 : 13 + Math.floor(R() * 3);
    rect(ctx, col, x, 104 - hgt + 4, center ? 5 : 3, hgt - 4);
    rect(ctx, "#f4e0b0", x + (center ? 1 : 0), 104 - hgt, 3, 3);
    rect(ctx, "#fff6c8", x - 1 + (center ? 1 : 0), 103 - hgt, 5, 1);
  }
  for (let i = 0; i < 5; i++) {
    const ax = mx + 6 + i * 19;
    rect(ctx, "#5a2e24", ax, 122, 14, base - 122); rect(ctx, "#5a2e24", ax + 2, 119, 10, 3); rect(ctx, "#5a2e24", ax + 4, 117, 6, 2);
    rect(ctx, "#3a1c18", ax + 2, 124, 10, base - 124);
    rect(ctx, stoneHi, ax + 4, 116, 6, 1);
  }
  rect(ctx, stoneSh, mx, 114, mw, 2);
  palm(ctx, 8, GROUND, 96, "#2a1430"); palm(ctx, 166, GROUND, 84, "#2a1430"); palm(ctx, 374, GROUND, 120, "#2a1430");
  rect(ctx, "#6f7a3a", 0, GROUND, W, H - GROUND); rect(ctx, "#a7a54c", 0, GROUND, W, 2);
  for (let x = 0; x < W; x += 5) rect(ctx, "#5a6430", x + ((x / 5) % 2) * 2, GROUND + 4 + (x % 3), 1, 2);
  rect(ctx, "#d7955f", 0, GROUND + 12, W, 6); rect(ctx, "#eab07a", 0, GROUND + 12, W, 1);
  return c;
}

// ---------------- 7. Hoover Tower, midnight ----------------
const HOOVER_X = 38, HOOVER_TOP = 34;
function nightBg() {
  const [c, ctx] = newCanvas();
  bands(ctx, ["#070b1e", "#0b1128", "#101833", "#151f40", "#1b274e", "#22305c", "#2a3a6a"], 0, 20);
  rect(ctx, "#2a3a6a", 0, 140, W, 20);
  const R = rng(3);
  for (let i = 0; i < 90; i++) rect(ctx, R() < 0.8 ? "#5a6a9a" : "#9aa8d8", Math.floor(R() * W), Math.floor(R() * 110), 1, 1);
  for (let yy = -8; yy <= 8; yy++) { const half = Math.round(Math.sqrt(64 - yy * yy)); rect(ctx, "#f3ecd0", 150 - half, 22 + yy, half * 2, 1); }
  for (let yy = -8; yy <= 8; yy++) { const half = Math.round(Math.sqrt(64 - yy * yy)); rect(ctx, "#0b1128", 154 - half, 20 + yy, half * 2, 1); }
  const x = HOOVER_X, top = HOOVER_TOP;
  for (let r = 14; r > 2; r -= 3) for (let yy = -r; yy <= r; yy++) { const half = Math.round(Math.sqrt(r * r - yy * yy)); rect(ctx, "rgba(255,170,90,0.05)", x + 12 - half, top + 2 + yy, half * 2, 1); }
  rect(ctx, "#2b2c44", x, top + 34, 24, GROUND - top - 34);
  rect(ctx, "#36385a", x, top + 34, 3, GROUND - top - 34);
  rect(ctx, "#1d1e30", x + 20, top + 34, 4, GROUND - top - 34);
  for (let y = top + 42; y < GROUND - 8; y += 9) for (const wx of [x + 6, x + 11, x + 16]) { rect(ctx, "#ffcf7a", wx, y, 2, 5); rect(ctx, "#a8742e", wx, y + 5, 2, 1); }
  rect(ctx, "#2b2c44", x - 3, top + 28, 30, 7); rect(ctx, "#ffdf9a", x - 2, top + 30, 28, 2);
  rect(ctx, "#2b2c44", x + 3, top + 14, 18, 14);
  for (let i = 0; i < 4; i++) rect(ctx, "#ffcf7a", x + 5 + i * 4, top + 17, 2, 8);
  rect(ctx, "#c4532e", x + 5, top + 4, 14, 10); rect(ctx, "#e0753a", x + 7, top, 10, 5);
  rect(ctx, "#f09a5a", x + 9, top - 4, 6, 4); rect(ctx, "#ffd08a", x + 11, top - 8, 2, 4);
  rect(ctx, "#f5a66a", x + 7, top + 4, 2, 10);
  const sil = "#10142a";
  rect(ctx, sil, 0, 118, 36, 32); rect(ctx, sil, 66, 112, 60, 38); rect(ctx, sil, 126, 122, 60, 28); rect(ctx, sil, 360, 116, 24, 34);
  for (let i = 0; i < 6; i++) rect(ctx, "#a8442a", 66 + i * 10, 108, 8, 4);
  for (const [wx, wy] of [[8, 126], [20, 134], [74, 120], [108, 120], [140, 130], [160, 128], [366, 124]]) rect(ctx, "#ffd27a", wx, wy, 3, 3);
  rect(ctx, "#0c0e1c", 14, 104, 2, 46); rect(ctx, "#0c0e1c", 11, 100, 8, 4); rect(ctx, "#fff0b8", 12, 101, 6, 3);
  for (let r = 1; r < 7; r++) rect(ctx, "rgba(255,230,160,0.06)", 15 - r * 6, GROUND - 2, r * 12, 4);
  rect(ctx, "#141a2c", 0, GROUND, W, H - GROUND); rect(ctx, "#232b48", 0, GROUND, W, 2);
  rect(ctx, "#0f2018", 0, GROUND + 10, W, H - GROUND - 10);
  for (let x2 = 0; x2 < W; x2 += 4) rect(ctx, "#163024", x2 + ((x2 / 4) % 2), GROUND + 10, 1, 2);
  return c;
}

const outdoorFrame = (pal, stand) => (ctx) => projectorStand(ctx, pal, stand);
const LOCATIONS = {
  quad:    { bg: quadBg, frame: outdoorFrame(), shadow: "short", tint: null },
  claw:    { bg: clawBg, frame: outdoorFrame(["#11131c", "#4a5470", "#2c3346", "#9aa6c8"]), shadow: "noon", tint: null },
  gates:   { bg: gatesBg, frame: outdoorFrame(["#1a1712", "#5a5040", "#38322a", "#a89a7a"], "#3a342a"), shadow: "short", tint: "rgba(255,210,140,0.05)" },
  hewlett: { bg: hewlettBg, frame: hallScreen, shadow: "spot", tint: "rgba(255,200,140,0.08)" },
  dish:    { bg: dishBg, frame: outdoorFrame(["#2a1a0e", "#7a5a34", "#4a3420", "#e0b070"], "#5a4024"), shadow: "long", tint: "rgba(255,170,70,0.12)" },
  memchu:  { bg: memchuBg, frame: outdoorFrame(["#1a0f1e", "#4a2e4a", "#2e1c30", "#c07a6a"], "#2a1626"), shadow: "long", tint: "rgba(255,120,60,0.14)" },
  night:   { bg: nightBg, frame: outdoorFrame(["#05060e", "#262b48", "#141830", "#4a5280"], "#0c0e1c"), shadow: "short", tint: "rgba(16,24,70,0.22)" },
};
LOCATIONS.sunset = LOCATIONS.memchu; // old name

// =====================================================================================
//  PROPS + FX
// =====================================================================================
function pBlock(ctx, x, y, flash) {
  rect(ctx, "#2a1a08", x - 1, y - 1, 18, 18);
  rect(ctx, flash ? "#fff0a0" : "#f0a830", x, y, 16, 16);
  rect(ctx, flash ? "#ffffff" : "#ffd36a", x, y, 16, 2);
  rect(ctx, "#b8701a", x, y + 14, 16, 2); rect(ctx, "#b8701a", x + 14, y, 2, 16);
  const ink = "#5a2e05";
  rect(ctx, ink, x + 4, y + 4, 3, 3); rect(ctx, ink, x + 9, y + 9, 3, 3);
  for (let i = 0; i < 8; i++) rect(ctx, ink, x + 11 - i, y + 4 + i, 1, 1);
}
function thought(ctx, x, y) {
  rect(ctx, "#11131c", x - 1, y - 1, 24, 12); rect(ctx, "#ffffff", x, y, 22, 10);
  rect(ctx, "#11131c", x + 1, y + 12, 3, 3); rect(ctx, "#ffffff", x + 2, y + 13, 1, 1);
  rect(ctx, "#11131c", x - 2, y + 16, 2, 2);
  const q = "#c8323a";
  rect(ctx, q, x + 9, y + 2, 4, 1); rect(ctx, q, x + 13, y + 3, 1, 2);
  rect(ctx, q, x + 11, y + 5, 2, 1); rect(ctx, q, x + 11, y + 6, 1, 1); rect(ctx, q, x + 11, y + 8, 1, 1);
}
function line(ctx, col, x0, y0, x1, y1, every = 1) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) | 0;
  for (let i = 0; i <= n; i++) if (i % every === 0) rect(ctx, col, Math.round(x0 + (x1 - x0) * i / Math.max(1, n)), Math.round(y0 + (y1 - y0) * i / Math.max(1, n)), 1, 1);
}

// =====================================================================================
//  AMBIENT LIFE (each location keeps 2-4 independent things moving)
// =====================================================================================
function makeAmbient() {
  const A = {
    clouds: [{ x: 20, y: 12, s: 1, v: 0.05 }, { x: 140, y: 26, s: 0.75, v: 0.035 }, { x: 250, y: 6, s: 1, v: 0.045 }, { x: 330, y: 40, s: 0.6, v: 0.03 }],
    walkers: [], cyclist: null, cycT: 300,
    pigeons: Array.from({ length: 4 }, (_, i) => ({ x: 20 + i * 37 + rnd(0, 10), y: 162 + Math.floor(rnd(0, 8)), v: Math.random() < 0.5 ? -0.08 : 0.08, peck: 0, fly: false, wait: 0 })),
    drops: [], ripples: [],
    squirrel: { x: -10, v: 1.6, run: 40, rest: 0, dir: 1 }, leaves: [],
    jogger: { x: -20, v: 0.55, dir: 1, wait: 0 }, hawk: 0,
    birds: Array.from({ length: 4 }, (_, i) => ({ x: rnd(-60, 160), y: rnd(20, 70), v: rnd(0.12, 0.22), ph: i * 7 })),
    motes: Array.from({ length: 22 }, () => ({ x: rnd(0, W), y: rnd(60, 150), v: rnd(0.03, 0.09), ph: rnd(0, 6.28) })),
    stars: Array.from({ length: 26 }, () => ({ x: Math.floor(rnd(0, W)), y: Math.floor(rnd(2, 100)), ph: rnd(0, 6.28), sp: rnd(0.02, 0.06) })),
    flies: Array.from({ length: 9 }, () => ({ x: rnd(0, W), y: rnd(110, 160), ph: rnd(0, 6.28) })),
    shooting: null, shootT: 240, flicker: 0,
    hall: makeHall(), tips: clawTips(34, 132),
  };
  return A;
}

function walkersStep(ctx, A, t, n, yb, run = false) {
  if (A.walkers.length < n && Math.random() < 0.01) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    A.walkers.push({ x: dir > 0 ? -10 : W + 4, dir, v: rnd(0.22, 0.38) * (run ? 2 : 1), lk: pick(LOOKS), ph: rnd(0, 4), yb: yb + Math.floor(rnd(-1, 2)) });
  }
  for (const w of A.walkers) {
    w.x += w.v * w.dir; w.ph += w.v * 0.45;
    tinyPerson(ctx, w.x, w.yb, w.ph, w.lk, w.dir, run);
  }
  A.walkers = A.walkers.filter((w) => w.x > -14 && w.x < W + 8);
}

function ambientBack(ctx, A, loc, t, s) {
  if (loc === "quad") {
    for (const c of A.clouds) { c.x += c.v; if (c.x > W + 10) c.x = -40; cloud(ctx, Math.round(c.x), c.y, c.s); }
    walkersStep(ctx, A, t, 3, 147);
    if (!A.cyclist && --A.cycT <= 0) { const d = Math.random() < 0.5 ? 1 : -1; A.cyclist = { x: d > 0 ? -20 : W + 4, d, lk: pick(LOOKS), ph: 0 }; }
    if (A.cyclist) {
      const c = A.cyclist; c.x += 1.3 * c.d; c.ph += 1.3;
      ctx.save(); if (c.d < 0) { ctx.translate(Math.round(c.x) * 2 + 12, 0); ctx.scale(-1, 1); }
      bike(ctx, c.x, 148, c.ph, c.lk); ctx.restore();
      if (c.x < -24 || c.x > W + 8) { A.cyclist = null; A.cycT = Math.floor(rnd(260, 520)); }
    }
  } else if (loc === "claw") {
    walkersStep(ctx, A, t, 4, 147);
    // water: arcs from every claw tip + a central spray, landing in the pool with ripples
    for (const arm of A.tips) {
      if (Math.random() < 0.55) {
        const a = arm[arm.length - 1], b = arm[arm.length - 4];
        A.drops.push({ x: a.x, y: a.y, vx: (a.x - b.x) * 0.25 + rnd(-0.15, 0.15), vy: rnd(-0.5, 0.1) });
      }
    }
    if (Math.random() < 0.7) A.drops.push({ x: 34 + rnd(-1, 1), y: 126, vx: rnd(-0.35, 0.35), vy: rnd(-2.1, -1.5) });
    for (const d of A.drops) {
      d.x += d.vx; d.y += d.vy; d.vy += 0.07;
      rect(ctx, d.vy < 0 ? "#e8f6ff" : "#9fd4f4", Math.round(d.x), Math.round(d.y), 1, 1);
      if (d.y > 138 && Math.abs(d.x - 34) < 28) { d.dead = true; if (Math.random() < 0.08) A.ripples.push({ x: Math.round(d.x), r: 1 }); }
      if (d.y > 150) d.dead = true;
    }
    A.drops = A.drops.filter((d) => !d.dead).slice(-260);
    for (const r of A.ripples) { r.r += 0.12; for (let i = -r.r; i <= r.r; i += 2) rect(ctx, "#bfe4fa", Math.round(r.x + i), 139 + (Math.abs(i) > r.r - 2 ? 0 : -1), 1, 1); }
    A.ripples = A.ripples.filter((r) => r.r < 5);
  } else if (loc === "gates") {
    walkersStep(ctx, A, t, 2, 147);
    // a student on the bench, typing away
    const k = Math.floor(t / 6) % 2;
    rect(ctx, "#2f3e5c", 16, 138, 8, 3); rect(ctx, "#2f3e5c", 22, 138, 2, 9);
    rect(ctx, "#2a6a8a", 15, 129, 7, 9); rect(ctx, "#e0aa80", 16, 124, 5, 5); rect(ctx, "#151515", 16, 123, 5, 2);
    rect(ctx, "#20242e", 22, 134, 7, 4); rect(ctx, "#bfe3ff", 23, 135, 5, 2); rect(ctx, "#e0aa80", 21 + k, 136, 2, 1);
    if ((t >> 7) % 3 === 0) rect(ctx, "#e0aa80", 18, 127, 1, 1); // a sip of boba now and then
    // leaves drifting down from the tree
    if (Math.random() < 0.012) A.leaves.push({ x: rnd(86, 112), y: 100, ph: rnd(0, 6) });
    for (const l of A.leaves) { l.y += 0.25; l.x += Math.sin(t / 20 + l.ph) * 0.3; rect(ctx, (l.ph | 0) % 2 ? "#c8a040" : "#8aa040", Math.round(l.x), Math.round(l.y), 2, 1); }
    A.leaves = A.leaves.filter((l) => l.y < GROUND + 20);
  } else if (loc === "dish") {
    drawDish(ctx, t);
    // hawk circling
    A.hawk += 0.012;
    const hx = 132 + Math.cos(A.hawk) * 26, hy = 16 + Math.sin(A.hawk) * 7, f = Math.floor(t / 10) % 3 === 0;
    rect(ctx, "#3a2a1e", Math.round(hx), Math.round(hy), 3, 1);
    rect(ctx, "#3a2a1e", Math.round(hx) - 3, Math.round(hy) - (f ? 1 : 0), 3, 1); rect(ctx, "#3a2a1e", Math.round(hx) + 3, Math.round(hy) - (f ? 1 : 0), 3, 1);
    // jogger on the trail
    const j = A.jogger;
    if (j.wait > 0) j.wait--;
    else {
      j.x += j.v * j.dir; tinyPerson(ctx, j.x, GROUND + 1, j.x * 0.45, LOOKS[3], j.dir, true);
      if (j.x > W + 10 || j.x < -20) { j.dir *= -1; j.wait = Math.floor(rnd(200, 420)); }
    }
  } else if (loc === "memchu") {
    for (const b of A.birds) {
      b.x += b.v; if (b.x > W + 10) { b.x = -20; b.y = rnd(20, 70); }
      const flap = Math.floor((t + b.ph) / 12) % 2;
      rect(ctx, "#3a1a3a", Math.round(b.x), Math.round(b.y) + flap, 2, 1); rect(ctx, "#3a1a3a", Math.round(b.x) + 2, Math.round(b.y) + 1, 1, 1); rect(ctx, "#3a1a3a", Math.round(b.x) + 3, Math.round(b.y) + flap, 2, 1);
    }
    walkersStep(ctx, A, t, 2, 149);
  } else if (loc === "night") {
    for (const st of A.stars) {
      const a = 0.5 + 0.5 * Math.sin(t * st.sp + st.ph);
      if (a > 0.35) rect(ctx, a > 0.85 ? "#ffffff" : "#b8c4f0", st.x, st.y, 1, 1);
      if (a > 0.92) { rect(ctx, "#6a78b0", st.x - 1, st.y, 1, 1); rect(ctx, "#6a78b0", st.x + 1, st.y, 1, 1); }
    }
    if (!A.shooting && --A.shootT <= 0) A.shooting = { x: rnd(90, 170), y: rnd(4, 24), life: 26 };
    if (A.shooting) {
      const sh = A.shooting; sh.x -= 2.4; sh.y += 1.1; sh.life--;
      for (let i = 0; i < 10; i++) rect(ctx, i < 2 ? "#ffffff" : i < 5 ? "#c8d4ff" : "#5a6aa8", Math.round(sh.x + i * 2.2), Math.round(sh.y - i * 1), 1, 1);
      if (sh.life <= 0) { A.shooting = null; A.shootT = Math.floor(rnd(300, 640)); }
    }
    // one office window in Hoover flickers (someone pulling an all-nighter)
    if (Math.random() < 0.02) A.flicker = Math.floor(rnd(4, 40));
    if (A.flicker > 0) { A.flicker--; if (A.flicker % 6 < 3) rect(ctx, "#2b2c44", HOOVER_X + 11, HOOVER_TOP + 69, 2, 5); }
  }
}

function ambientFront(ctx, A, loc, t, s) {
  const chrisMid = s.chrisX + 24;
  if (loc === "quad") {
    for (const pg of A.pigeons) {
      if (pg.fly) {
        pg.x += pg.v * 14; pg.y -= 0.7;
        if (pg.y < 90 || pg.x < -10 || pg.x > W + 10) { pg.fly = false; pg.wait = Math.floor(rnd(200, 500)); pg.x = pg.v > 0 ? -6 : W + 2; pg.y = 162 + Math.floor(rnd(0, 8)); }
      } else if (pg.wait > 0) { pg.wait--; continue; }
      else {
        if (pg.peck > 0) pg.peck--; else if (Math.random() < 0.01) pg.peck = 30;
        else pg.x += pg.v;
        if (Math.random() < 0.004) pg.v *= -1;
        if (Math.abs(chrisMid - pg.x) < 16 && (s.mood === "cheer" || Math.abs(s.walkV) > 0.1)) { pg.fly = true; pg.v = pg.x < chrisMid ? -0.09 : 0.09; }
      }
      pigeon(ctx, pg, t);
    }
  } else if (loc === "gates") {
    const q = A.squirrel;
    if (q.rest > 0) { q.rest--; } else { q.x += q.v * q.dir; if (--q.run <= 0) { q.rest = Math.floor(rnd(30, 90)); q.run = Math.floor(rnd(20, 60)); if (Math.random() < 0.3) q.dir *= -1; } }
    if (q.x > W + 10) { q.x = W + 6; q.dir = -1; q.rest = 200; } if (q.x < -14) { q.x = -10; q.dir = 1; q.rest = 200; }
    const x = Math.round(q.x), y = 168, hop = q.rest ? 0 : Math.floor(t / 3) % 2, tail = q.rest && Math.floor(t / 8) % 2;
    const b = q.dir > 0 ? 0 : 1;
    rect(ctx, "#8a5a32", x, y - 3 - hop, 5, 3); rect(ctx, "#8a5a32", x + (b ? -1 : 4), y - 5 - hop, 2, 2);
    rect(ctx, "#1a1020", x + (b ? -1 : 5), y - 5 - hop, 1, 1);
    rect(ctx, "#a8784a", x + (b ? 5 : -2), y - 6 - hop - tail, 2, 5); rect(ctx, "#a8784a", x + (b ? 6 : -3), y - 8 - hop - tail, 2, 3);
  } else if (loc === "hewlett") {
    drawHall(ctx, A.hall, t);
  } else if (loc === "dish") {
    for (let i = 0; i < 14; i++) {
      const gx = 10 + i * 27 + (i % 3) * 5, gy = 168 + (i % 2) * 4, lean = Math.round(Math.sin(t / 40 + i) * 1.2);
      rect(ctx, "#e8b860", gx + lean, gy - 4, 1, 4); rect(ctx, "#c8923e", gx + 2, gy - 3, 1, 3); rect(ctx, "#f2cc7a", gx - 2 + lean, gy - 3, 1, 3);
    }
  } else if (loc === "memchu") {
    for (const m of A.motes) {
      m.y -= m.v; m.x += Math.sin(t / 60 + m.ph) * 0.12; if (m.y < 40) { m.y = 150; m.x = rnd(0, W); }
      if (Math.sin(t / 30 + m.ph) > -0.2) rect(ctx, "rgba(255,226,150,0.7)", Math.round(m.x), Math.round(m.y), 1, 1);
    }
  } else if (loc === "night") {
    for (const fl of A.flies) {
      fl.x += Math.sin((t + fl.ph * 50) / 90) * 0.15 + 0.03; fl.y += Math.cos((t + fl.ph * 40) / 70) * 0.1;
      if (fl.x > W) fl.x = 0;
      if (Math.sin(t / 25 + fl.ph) > 0) {
        rect(ctx, "rgba(220,255,120,0.18)", Math.round(fl.x) - 1, Math.round(fl.y) - 1, 3, 3);
        rect(ctx, "#e8ff8a", Math.round(fl.x), Math.round(fl.y), 1, 1);
      }
    }
  }
}

// =====================================================================================
//  SCENE
// =====================================================================================
const PACE_MIN = 50, PACE_MAX = 128, PACE_NEAR = 150;  // x range; NEAR = just in front of the screen's lower-left
const VIEWS = ["front", "q", "side"];

// ---- compositional acting -------------------------------------------------------------
// While talking, three layers run on their own random clocks and are combined every frame:
//   LOWER (feet / position), UPPER (arms + props), HEAD (gaze, tilt, nods, expression accents),
// plus rare SPECIAL moments that take over for a second or two. Combinations rarely recur.
const LOWER = [["stand", 2.6], ["shift", 2], ["step", 2.4], ["walk", 2.2], ["toScreen", 1.1], ["rock", 1], ["lean", 0.9]];
const UPPER = [
  ["explain", 2.6], ["stick", 1.5], ["laser", 1.9], ["count", 1.2], ["shrug", 0.9], ["rub", 0.7], ["hips", 0.8],
  ["scratch", 0.6], ["emphasize", 1.2], ["bigidea", 0.9], ["sip", 0.45], ["chop", 1], ["pocket", 0.9],
  ["chin", 0.9], ["airquote", 0.8], ["thumbs", 0.7], ["wag", 0.8], ["swing", 1.1], ["palms", 1.2], ["brows", 0.7],
];
const WALKABLE = new Set(["explain", "count", "chop", "pocket", "chin", "airquote", "thumbs", "wag", "swing", "palms", "emphasize", "rub"]);
const STILL_UPPER = new Set(["stick", "laser", "sip", "scratch"]);          // these keep his feet planted
const HEADS = [["aud", 3], ["slide", 2], ["tilt", 1.4], ["nod", 1.1], ["brows", 0.9], ["smile", 1.1], ["squint", 0.7]];
const SPECIALS = ["spin", "hop", "peek", "glasses", "trip", "wave", "you", "watch", "local", "local", "eyepop", "bigjump", "doubletake", "eyepop"];
// gesture families the facecam energy pushes toward (big) or away from (calm)
const BIG = new Set(["emphasize", "bigidea", "chop", "palms", "shrug", "explain", "count", "wag", "thumbs"]);
const CALM = new Set(["pocket", "hips", "sip", "chin", "scratch", "rub", "stick", "laser", "swing"]);
const HIGH = new Set(["bigidea", "airquote", "wag", "scratch", "thumbs", "count"]);
const EXPR_POOL = {
  explain: ["explain", "happy", "excited", "explain"], count: ["explain", "excited"], chop: ["explain", "smug", "excited"],
  pocket: ["explain", "smug", "happy"], chin: ["thinking", "explain"], airquote: ["smug", "happy"], thumbs: ["happy", "excited"],
  wag: ["smug", "explain"], swing: ["neutral", "explain", "happy"], palms: ["explain", "happy", "surprised"],
};
function wpick(list, exclude = []) {
  const pool = list.filter(([n]) => !exclude.includes(n));
  const src = pool.length ? pool : list;
  let r = Math.random() * src.reduce((a, [, w]) => a + w, 0);
  for (const [n, w] of src) if ((r -= w) <= 0) return n;
  return src[src.length - 1][0];
}
const mirror = (pt) => [23 - pt[0], pt[1]];

export function makeScene(canvas, opts = {}) {
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  const off = document.createElement("canvas"); off.width = OFF_W; off.height = OFF_H;
  const octx = off.getContext("2d");
  const laserEl = opts.laser || document.getElementById("laser");
  const bgCache = {};
  const A = makeAmbient();

  const state = {
    mood: "idle", mouthOpen: false, location: "quad",
    chrisX: 92, facing: 1, view: "front", viewQueue: [], viewT: 0,
    jump: 0, vy: 0, walkDist: 0, hopT: 0, walkV: 0,
    hands: { L: { x: 4, y: 28 }, R: { x: 19, y: 28 } },
    lean: 0, headDx: 0, headDy: 0,
    blinkT: 0, nextBlink: 150, emphT: 0, closedFor: 0, lastMouth: false,
    beat: null, recent: [], lastPointer: "laser", moodT: 0, prevMood: "idle",
    low: null, lowRecent: [], head: null, special: null, specialLast: {}, lastSpecialT: -9999,
    outfit: makeOutfit(), glassesPos: null,
    stick: 0, stickTip: null, laser: null, look: 0,
    micro: { ph1: rnd(0, 6), ph2: rnd(0, 6), glance: 0, glanceT: 120 },
    block: null, coins: [], sparks: [], t: 0,
    pop: 0, popV: 0, sy: 1, syV: 0, jit: 0,           // eye-pop spring, squash & stretch spring
    mim: null, energy: 0, lastSpike: -999, lastFollow: -999,
    frozen: false, freezeReq: false, fz: null, thawT: 0, urgency: 0,
  };
  // jumps stretch on take-off and squash on landing
  function jumpUp(v) { state.vy = -v; state.jump = -0.01; state.sy = 1.1 + v * 0.035; state.syV = 0; }
  function popEyes(k = 0.8) { state.popV += k; }

  // ------------------------------------------------ turning through in-between views
  function turnTo(view, facing) {
    const cur = state.viewQueue.length ? state.viewQueue[state.viewQueue.length - 1] : { view: state.view, facing: state.facing };
    if (cur.view === view && (cur.facing === facing || view === "front")) return;
    const path = [];
    let v = VIEWS.indexOf(cur.view), f = cur.facing;
    if (f !== facing && v > 0) { while (v > 0) { v--; path.push({ view: VIEWS[v], facing: f }); } }
    f = facing;
    const target = VIEWS.indexOf(view);
    while (v !== target) { v += Math.sign(target - v); path.push({ view: VIEWS[v], facing: f }); }
    if (!path.length) path.push({ view, facing });
    state.viewQueue.push(...path);
  }
  const turning = () => state.viewQueue.length > 0;

  // ------------------------------------------------ talk layers
  const moving = () => !!(state.low && state.low.tx != null && Math.abs(state.low.tx - state.chrisX) > 0.5);

  function newLower(force, toX) {
    const s = state;
    let type = force || wpick(LOWER, s.lowRecent);
    if (!force && s.beat && STILL_UPPER.has(s.beat.type)) type = wpick([["stand", 2.6], ["shift", 2], ["rock", 0.6], ["lean", 0.5]], s.lowRecent);
    if (type === "lean" && s.chrisX < 118) type = "toScreen";
    const L = { type, t: 0, dur: Math.floor(rnd(70, 210)), speed: rnd(0.25, 0.8), k: rnd(-1, 1) };
    if (type === "step") { L.tx = clamp(s.chrisX + pick([-1, 1]) * rnd(8, 18), PACE_MIN, PACE_MAX); L.speed = rnd(0.3, 0.55); }
    if (type === "walk") {
      let tx = rnd(PACE_MIN, PACE_MAX);
      if (Math.abs(tx - s.chrisX) < 26) tx = s.chrisX < 90 ? s.chrisX + rnd(28, 52) : s.chrisX - rnd(28, 52);
      L.tx = clamp(tx, PACE_MIN, PACE_MAX);
    }
    if (type === "toScreen") { L.tx = rnd(130, PACE_NEAR); L.speed = rnd(0.35, 0.65); }
    if (toX != null) { L.tx = clamp(toX, PACE_MIN, PACE_NEAR); L.speed = rnd(0.55, 0.85); }
    if (type === "lean") { L.dur = Math.floor(rnd(90, 170)); turnTo("q", 1); }
    if (L.tx != null) turnTo("q", L.tx > s.chrisX ? 1 : -1);
    s.lowRecent = [type, ...s.lowRecent].slice(0, 2);
    s.low = L;
  }

  function pickBeat() {
    const s = state;
    let list = UPPER.filter(([n]) => !moving() || WALKABLE.has(n));
    if (s.chrisX < 100) list = list.filter(([n]) => n !== "stick");
    list = list.map(([n, w]) => [n, (n === "stick" && s.lastPointer === "laser") || (n === "laser" && s.lastPointer === "stick") ? w * 1.5 : w]);
    if (s.mim) { // copy the real Chris: animated when he's animated, calm when he's calm, hands up when his are
      const e = s.energy, hi = s.mim.hi || 0;
      list = list.map(([n, w]) => [n, w * (BIG.has(n) ? 0.4 + e * 2.6 : CALM.has(n) ? 1.7 - e * 1.4 : 1) * (HIGH.has(n) && hi > 0.45 && e > 0.3 ? 2.2 : 1)]);
    }
    startBeat(wpick(list, s.recent.slice(0, 5)));
    if (s.beat.type !== "count" && s.beat.type !== "sip") s.beat.dur = Math.floor(s.beat.dur * (1.15 - s.energy * 0.5));
  }

  function startBeat(type, arg) {
    const s = state;
    if (type === "walk") { newLower("walk"); if (arg != null) { s.low.tx = clamp(arg, PACE_MIN, PACE_NEAR); turnTo("q", s.low.tx > s.chrisX ? 1 : -1); } type = "swing"; }
    s.recent = [type, ...s.recent].slice(0, 6);
    if (type === "stick" || type === "laser") s.lastPointer = type;
    if (STILL_UPPER.has(type) && moving()) newLower(pick(["stand", "shift"]));
    const free = !moving();               // only turn the body when the feet aren't walking
    const tt = (view, facing) => { if (free) turnTo(view, facing); };
    const b = { type, t: 0, dur: Math.floor(rnd(70, 140)), side: Math.random() < 0.5 ? "L" : "R", k: Math.floor(rnd(0, 100)) };
    b.expr = pick(EXPR_POOL[type] || ["explain"]);
    switch (type) {
      case "stick": b.dur = Math.floor(rnd(110, 170)); tt("side", 1); b.tipY = rnd(SCREEN.y + 14, SCREEN.y + SCREEN.h - 14); break;
      case "laser": {
        b.dur = Math.floor(rnd(120, 180)); tt("q", 1);
        b.shape = pick(["underline", "circle", "zigzag", "circle", "underline", "arrow"]);
        b.cx = rnd(SCREEN.x + 40, SCREEN.x + SCREEN.w - 40); b.cy = rnd(SCREEN.y + 22, SCREEN.y + SCREEN.h - 22);
        b.pts = Array.from({ length: 4 }, () => [rnd(SCREEN.x + 18, SCREEN.x + SCREEN.w - 18), rnd(SCREEN.y + 14, SCREEN.y + SCREEN.h - 14)]);
        s.laser = s.laser || { x: b.cx, y: b.cy };
        break;
      }
      case "explain": b.dur = Math.floor(rnd(80, 150)); b.keys = shuffle(EXPLAIN.slice()); b.hold = Math.floor(rnd(14, 34)); tt("front", s.facing); break;
      case "count": b.dur = 30 * 3 + 16; tt(Math.random() < 0.6 ? "front" : "q", s.facing); break;
      case "shrug": b.dur = Math.floor(rnd(50, 70)); tt("front", s.facing); break;
      case "rub": b.dur = Math.floor(rnd(50, 80)); tt("front", s.facing); break;
      case "hips": case "pocket": b.dur = Math.floor(rnd(70, 120)); tt(Math.random() < 0.5 ? "front" : "q", Math.random() < 0.5 ? 1 : -1); break;
      case "brows": b.dur = Math.floor(rnd(50, 70)); tt("front", s.facing); break;
      case "scratch": b.dur = Math.floor(rnd(60, 80)); tt("q", Math.random() < 0.5 ? 1 : -1); break;
      case "emphasize": b.dur = Math.floor(rnd(56, 80)); tt("front", s.facing); break;
      case "bigidea": b.dur = Math.floor(rnd(60, 80)); tt("front", s.facing); break;
      case "sip": b.dur = 96; tt("q", Math.random() < 0.5 ? 1 : -1); break;
      case "chop": b.dur = Math.floor(rnd(50, 76)); tt("q", Math.random() < 0.5 ? 1 : -1); break;
      case "chin": b.dur = Math.floor(rnd(70, 120)); tt(pick(["front", "q"]), s.facing); break;
      case "airquote": b.dur = Math.floor(rnd(40, 60)); tt("front", s.facing); break;
      case "thumbs": b.dur = Math.floor(rnd(40, 70)); tt("front", s.facing); break;
      case "wag": b.dur = Math.floor(rnd(45, 70)); tt(pick(["front", "q"]), s.facing); break;
      case "palms": b.dur = Math.floor(rnd(60, 110)); tt("front", s.facing); break;
      case "swing": b.dur = Math.floor(rnd(60, 130)); break;
    }
    s.beat = b;
  }

  function newHead() {
    const s = state;
    const type = wpick(HEADS, s.head ? [s.head.type] : []);
    s.head = { type, t: 0, dur: Math.floor(rnd(40, 150)), d: pick([-1, 1]) };
  }

  // rare moments (one roughly every 10-20 s, the same one at most once a minute)
  function maybeSpecial() {
    const s = state;
    if (s.special || s.t - s.lastSpecialT < 240 || s.t % 60 !== 0 || Math.random() > 0.1 + s.energy * 0.12) return;
    const opts = SPECIALS.filter((n) => s.t - (s.specialLast[n] ?? -1e9) > 1500);
    if (opts.length) startSpecial(pick(opts));
  }
  function startSpecial(type) {
    const s = state;
    s.lastSpecialT = s.t; s.specialLast[type] = s.t;
    if (type === "local") type = "local_" + (s.location === "sunset" ? "memchu" : s.location);
    const X = { type, t: 0, dur: 70, phase: 0 };
    s.viewQueue = [];
    switch (type) {
      case "spin": X.dur = 52; break;
      case "hop": X.dur = 44; break;
      case "peek": X.dur = 400; s.low = { type: "toScreen", t: 0, dur: 400, tx: 154, speed: 0.7 }; turnTo("q", 1); break;
      case "glasses": X.dur = 140; turnTo("q", 1); break;
      case "trip": X.dur = 70; X.dir = s.facing || 1; break;
      case "wave": X.dur = 90; X.dir = pick([-1, 1]); turnTo("q", X.dir); break;
      case "you": X.dur = 76; turnTo("front", s.facing); break;
      case "watch": X.dur = 90; turnTo("front", s.facing); break;
      case "eyepop": X.dur = 84; turnTo("front", s.facing); break;
      case "bigjump": X.dur = 78; turnTo("front", s.facing); break;
      case "doubletake": X.dur = 100; turnTo("q", 1); break;
      case "local_quad": {
        const pg = (A.pigeons || []).filter((q) => !q.fly).sort((a, b) => Math.abs(a.x - s.chrisX) - Math.abs(b.x - s.chrisX))[0];
        X.tx = clamp(pg ? pg.x - 20 : s.chrisX - 24, PACE_MIN - 20, PACE_MAX); X.dur = 110; turnTo("q", X.tx > s.chrisX ? 1 : -1); break;
      }
      case "local_claw": case "local_gates": case "local_dish": case "local_memchu": X.dur = 100; turnTo("q", -1); break;
      case "local_hewlett": X.dur = 90; turnTo("front", 1); break;
      case "local_night": X.dur = 100; turnTo("front", s.facing); break;
    }
    s.special = X;
  }

  // keep the laser off the facecam inset in the screen's bottom-right corner
  function offCam([x, y]) {
    if (x > SCREEN.x + SCREEN.w * 0.6 && y > SCREEN.y + SCREEN.h * 0.5) return [x - SCREEN.w * 0.35, y - SCREEN.h * 0.3];
    return [x, y];
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // hand-target keyframes (local sprite coords, front-view shoulders at x 6 / 17, y 19)
  const REST = { L: [4, 28], R: [19, 28] };
  const EXPLAIN = [
    { L: [1, 24], R: [22, 24] }, { L: [-1, 19], R: [24, 19] }, { L: [3, 27], R: [23, 16] },
    { L: [0, 21], R: [20, 27] }, { L: [2, 22], R: [22, 22] }, { L: [5, 27], R: [25, 21] },
    { L: [6, 22], R: [17, 22] }, { L: [-1, 26], R: [21, 18] },
  ];
  // put a one-handed pose on the beat's chosen side
  const oneHand = (b, active, other = REST.L) => b.side === "R" ? { R: active, L: other } : { L: mirror(active), R: mirror(other) };

  // ---- feet: walking moves Chris and drives the legs; standing variants add weight shifts
  function lowerPose(T) {
    const s = state;
    if (!s.low) newLower();
    const L = s.low; L.t++;
    T.moving = false;
    if (L.tx != null) {
      const dx = L.tx - s.chrisX;
      if (Math.abs(dx) > 0.5 && !turning()) {
        const step = Math.sign(dx) * Math.min(L.speed, Math.abs(dx));
        s.chrisX += step; s.walkDist += Math.abs(step); s.walkV = step;
        T.legs = ["stepA", "stand", "stepB", "stand"][Math.floor(s.walkDist / 3) % 4];
        T.swing = Math.sin(s.walkDist / 3.8);
        T.lean = Math.round(T.swing * 0.6) + (L.speed > 0.6 ? 1 : 0);
        T.moving = true;
      } else if (Math.abs(dx) <= 0.5) { s.walkV = 0; if (L.type !== "toScreen" || L.t > L.dur) L.t = Math.max(L.t, L.dur - 20); }
    } else {
      s.walkV = 0;
      if (L.type === "shift") T.lean = Math.round(L.k * 1.6);
      if (L.type === "rock") { const up = Math.floor(L.t / 14) % 2; T.legs = up ? "hop" : "stand"; T.bob = up ? -1 : 0; }
      if (L.type === "lean") T.lean = 2;
    }
    if (L.t >= L.dur && !turning()) s.low = null;
  }

  // ---- gaze / tilt / nods / expression accents
  function headPose(T) {
    const s = state;
    if (!s.head) newHead();
    const h = s.head; h.t++;
    if (T.lockHead) { if (h.t >= h.dur) s.head = null; return; }
    switch (h.type) {
      case "slide": T.headDx = (T.headDx || 0) + 1; T.look = 1; break;
      case "tilt": T.headDx = (T.headDx || 0) + (Math.floor(h.t / 30) % 2 ? h.d : 0); break;
      case "nod": T.headDy = (T.headDy || 0) + (h.t < 36 && Math.floor(h.t / 8) % 2 ? 1 : 0); break;
      case "brows": if (h.t % 26 === 2) state.emphT = 10; break;
      case "smile": if (T.expr === "explain" || T.expr === "neutral") T.expr = "happy"; break;
      case "squint": if (T.expr === "explain") T.expr = "smug"; break;
      default: T.look = T.look || 0;
    }
    if (h.t >= h.dur) s.head = null;
  }

  // ---- mimic the facecam: energy, sudden movements, and where he's standing
  function followCam() {
    const s = state, m = s.mim;
    if (!m) { s.energy *= 0.98; return; }
    s.energy += (m.energy - s.energy) * 0.12;
    if (s.special) return;
    if (m.spike && s.t - s.lastSpike > 70) {
      s.lastSpike = s.t; s.emphT = 12;
      const r = Math.random();
      if (r < 0.12 && s.t - s.lastSpecialT > 240) startSpecial(pick(["eyepop", "bigjump", "doubletake"]));
      else if (r < 0.4) { popEyes(0.75); s.jit = 8; }
      else if (r < 0.62 && s.jump === 0) jumpUp(1.7);
      else if (!moving()) startBeat(pick(m.hi > 0.45 ? ["bigidea", "wag", "airquote"] : ["emphasize", "chop", "palms", "shrug"]));
    }
    // he walked across the room on camera: walk there too
    if (m.energy > 0.3 && s.t - s.lastFollow > 150 && !moving()) {
      const tx = clamp(89 + (m.cx - 0.5) * 190, PACE_MIN, PACE_NEAR);
      if (Math.abs(tx - s.chrisX) > 22) { s.lastFollow = s.t; newLower("walk", tx); }
    }
  }

  function talkTargets() {
    const s = state;
    const T = { L: REST.L, R: REST.R, lean: 0, headDx: 0, headDy: 0, expr: "explain", legs: "stand", laser: false, stick: false, remote: false };
    followCam();
    maybeSpecial();
    if (s.special) { specialPose(T); return T; }
    lowerPose(T);
    if (!s.beat) pickBeat();
    upperPose(s.beat, T);
    headPose(T);
    const b = s.beat;
    if (b.t >= b.dur && !turning()) { s.stick = 0; pickBeat(); }
    if (s.jit > 0) { T.jit = s.t; s.jit--; }
    return T;
  }

  function upperPose(b, T) {
    const s = state;
    b.t++;
    const ready = !turning();
    switch (b.type) {
      case "swing": {
        const sw = T.swing ?? Math.sin(b.t / 22) * 0.4;
        T.L = [4 - sw * 2.5, 27 - Math.abs(sw)]; T.R = [19 + sw * 2.5, 27 - Math.abs(sw)];
        T.expr = b.expr;
        break;
      }
      case "chin": {
        Object.assign(T, oneHand(b, [14, 15 + (Math.floor(b.t / 18) % 2)], [8, 25]));
        T.handOverFace = true; T.lockHead = true; T.headDx = b.side === "R" ? -1 : 1;
        T.expr = Math.floor(b.t / 50) % 2 ? "thinking" : "explain";
        break;
      }
      case "airquote": {
        const f = Math.floor(b.t / 7) % 2;
        T.L = [2, 12 + f]; T.R = [21, 12 + f]; T.fingers = { side: "R", n: 2 };
        T.expr = "smug"; T.headDx = b.k % 2 ? 1 : -1;
        break;
      }
      case "thumbs": {
        Object.assign(T, oneHand(b, [21, 17 - (b.t < 10 ? 0 : 1)], [5, 27]));
        T.thumb = b.side; T.expr = b.expr;
        if (b.t === 10) s.emphT = 10;
        break;
      }
      case "wag": {
        const w = Math.floor(b.t / 5) % 2;
        Object.assign(T, oneHand(b, [20 + w * 2, 13], [5, 27]));
        T.fingers = { side: b.side, n: 1 }; T.expr = b.expr;
        break;
      }
      case "palms": {
        const bob = Math.sin(b.t / 9) * 1.5;
        T.L = [5, 22 + bob]; T.R = [18, 22 - bob]; T.lean = Math.round(Math.sin(b.t / 40));
        T.expr = b.expr;
        if (b.t % 40 === 20) s.emphT = 8;
        break;
      }
      case "stick": {
        T.L = [10, 26];
        if (ready) {
          const ph = b.t;
          if (ph % 44 === 0) b.tipY = clamp(b.tipY + rnd(-26, 26), SCREEN.y + 10, SCREEN.y + SCREEN.h - 10);
          const extend = clamp((ph - 4) / 12, 0, 1) * clamp((b.dur - ph) / 10, 0, 1);
          s.stick = extend;
          s.stickTip = { x: SCREEN.x - 6 + ((Math.floor(ph / 8) % 2) ? -1 : 0), y: b.tipY };
          const hx = s.chrisX + 16, hy = GROUND - LH * S + 20 * S;
          const ang = Math.atan2(s.stickTip.y - hy, s.stickTip.x - hx);
          T.R = [13 + Math.cos(ang) * 12, 19 + Math.sin(ang) * 12];
          T.headDx = 1; T.expr = (Math.floor(ph / 50) % 2) ? "explain" : "happy";
          T.stick = true;
        }
        break;
      }
      case "laser": {
        T.L = [5, 26];
        if (ready) {
          T.R = [25, 18]; T.remote = true; T.laser = true; T.headDx = 1; T.expr = b.t % 120 < 60 ? "explain" : "smug";
          const L = s.laser, u = clamp(b.t / (b.dur - 10), 0, 1);
          let tx, ty;
          if (b.shape === "underline") { const k = u < 0.5 ? u * 2 : 2 - u * 2; tx = b.cx - 34 + 68 * k; ty = b.cy; }
          else if (b.shape === "circle") { const a = u * Math.PI * 3.2; tx = b.cx + Math.cos(a) * 20; ty = b.cy + Math.sin(a) * 11; }
          else { const seg = Math.min(3, Math.floor(u * 4)), f = u * 4 - seg; const [a0, a1] = [b.pts[seg], b.pts[Math.min(3, seg + 1)]]; tx = a0[0] + (a1[0] - a0[0]) * Math.min(1, f * 1.6); ty = a0[1] + (a1[1] - a0[1]) * Math.min(1, f * 1.6); }
          [tx, ty] = offCam([tx, ty]);
          L.x += (tx - L.x) * 0.22 + rnd(-0.35, 0.35);
          L.y += (ty - L.y) * 0.22 + rnd(-0.35, 0.35);
          if (b.t > b.dur - 8) T.laser = false;
        }
        break;
      }
      case "explain": {
        const k = b.keys[Math.floor(b.t / b.hold) % b.keys.length];
        const wob = Math.sin(b.t / 6) * 0.8;
        T.L = [k.L[0], k.L[1] + wob]; T.R = [k.R[0], k.R[1] - wob];
        T.lean = Math.round(Math.sin(b.t / 30 + b.k) * 1.2);
        T.headDx = Math.round(Math.sin(b.t / 40 + b.k));
        T.expr = ["explain", "happy", "explain", "excited"][Math.floor(b.t / 60 + b.k) % 4];
        break;
      }
      case "count": {
        const n = clamp(Math.floor((b.t - 6) / 30) + 1, 1, 3);
        Object.assign(T, oneHand(b, [21, 15 - (b.t % 30 < 6 ? 1 : 0)], [8, 23]));
        T.fingers = { side: b.side, n };
        if (b.t % 30 === 6) s.emphT = 10;
        T.expr = n === 3 ? "excited" : "explain"; T.headDx = b.side === "R" ? 1 : -1;
        break;
      }
      case "shrug": {
        const up = b.t > 10 && b.t < b.dur - 10;
        T.L = up ? [-1, 22] : [2, 26]; T.R = up ? [24, 22] : [21, 26];
        T.headDy = up ? -1 : 0; T.headDx = up ? (b.k % 2 ? 1 : -1) : 0;
        T.expr = b.k % 2 ? "smug" : "surprised";
        break;
      }
      case "rub": {
        const k = Math.floor(b.t / 4) % 2;
        T.L = [9 + k, 23]; T.R = [14 + k, 23]; T.lean = 0; T.expr = b.t > 20 ? "excited" : "happy";
        T.headDy = Math.floor(b.t / 20) % 2;
        break;
      }
      case "hips": {
        T.L = [3, 25]; T.R = [20, 25]; T.lean = Math.round(Math.sin(b.t / 45 + b.k)); T.expr = b.k % 3 ? "smug" : "neutral";
        T.look = Math.floor(b.t / 40) % 2 ? 1 : -1;
        break;
      }
      case "pocket": {
        Object.assign(T, oneHand(b, [21, 15 + Math.round(Math.sin(b.t / 8) * 2)], [7, 28]));
        T.expr = "explain"; T.lean = b.side === "R" ? 1 : -1;
        break;
      }
      case "brows": {
        T.L = [3, 27]; T.R = [20, 27];
        if (b.t % 20 === 2) s.emphT = 10;
        T.expr = b.t < b.dur / 2 ? "surprised" : "smug"; T.headDx = b.k % 2 ? 1 : -1; T.look = b.k % 2 ? 1 : -1;
        break;
      }
      case "scratch": {
        T.R = [15 + (Math.floor(b.t / 5) % 2), 1]; T.L = [5, 27]; T.handOverFace = "arm";
        T.expr = "thinking"; T.headDx = -1; T.headDy = 0;
        break;
      }
      case "emphasize": {
        const down = Math.floor(b.t / 14) % 2 === 1;
        T.L = down ? [6, 24] : [3, 17]; T.R = down ? [17, 24] : [20, 17];
        T.lean = down ? 1 : 0; T.headDy = down ? 1 : 0; T.expr = "excited";
        if (down && b.t % 14 === 0) s.emphT = 8;
        break;
      }
      case "bigidea": {
        const u = clamp(b.t / 18, 0, 1);
        T.L = [4 - u * 7, 28 - u * 20]; T.R = [19 + u * 7, 28 - u * 20];
        T.expr = u < 1 ? "surprised" : "excited"; T.headDy = u === 1 ? -1 : 0;
        if (b.t === 18) s.emphT = 14;
        break;
      }
      case "sip": {
        const up = b.t > 22 && b.t < 60;
        T.R = up ? [14, 12] : [20, 22]; T.L = [5, 27]; T.mug = true; T.steam = Math.floor(b.t / 8);
        T.handOverFace = up ? "arm" : false;
        T.expr = up ? "neutral" : b.t >= 60 ? "happy" : "explain"; T.headDy = up ? -1 : 0;
        break;
      }
      case "nod": {
        T.L = [3, 26]; T.R = [20, 26];
        T.headDy = b.t < 40 && Math.floor(b.t / 9) % 2 ? 1 : 0;
        T.expr = "happy";
        break;
      }
      case "chop": {
        const up = Math.floor(b.t / 10) % 2 === 0;
        Object.assign(T, oneHand(b, up ? [22, 14] : [22, 24], [4, 27]));
        T.lean = up ? 0 : 1; T.expr = "explain";
        if (!up && b.t % 10 === 0) s.emphT = 8;
        break;
      }
    }
    // when the feet are walking, keep the arm swing under one-handed gestures
    if (T.moving && T.swing != null && ["count", "chop", "pocket", "thumbs", "wag"].includes(b.type)) {
      const other = b.side === "R" ? "L" : "R", sw = T.swing;
      T[other] = other === "L" ? [4 - sw * 2.5, 27 - Math.abs(sw)] : [19 + sw * 2.5, 27 - Math.abs(sw)];
    }
  }

  // ---- rare moments: they own the whole body for a second or two
  function specialPose(T) {
    const s = state, X = s.special;
    X.t++;
    const u = X.t;
    switch (X.type) {
      case "spin": {
        const seq = [["q", 1], ["side", 1], ["side", -1], ["q", -1], ["front", 1]];
        const k = Math.min(seq.length - 1, Math.floor(u / 9));
        s.view = seq[k][0]; s.facing = seq[k][1];
        T.L = [-1, 21]; T.R = [24, 21]; T.expr = "excited"; T.legs = u % 18 < 9 ? "stepA" : "stepB";
        break;
      }
      case "eyepop": { // something on the slide shocks him: eyes spring out, jaw drops, little jump, shakes it off
        if (u < 8) { T.L = [5, 25]; T.R = [18, 25]; T.expr = "thinking"; T.look = 1; T.squat = u > 3; }
        else if (u < 52) {
          if (u === 8) { popEyes(1.1); jumpUp(2.2); s.emphT = 16; }
          T.pop = 1.25; T.expr = "shock"; T.L = [-2, 15 + (u % 4 < 2 ? 0 : 2)]; T.R = [25, 15 + (u % 4 < 2 ? 2 : 0)];
          T.lean = u % 6 < 3 ? -1 : 1; T.jit = u;
        } else { T.L = [4, 27]; T.R = [19, 27]; T.headDx = Math.floor(u / 3) % 2 ? 1 : -1; T.expr = u < 66 ? "surprised" : "happy"; }
        break;
      }
      case "bigjump": { // crouch, launch with arms up, land in a squash
        if (u < 12) { T.squat = true; T.L = [-1, 30]; T.R = [24, 30]; T.expr = "smug"; T.headDy = 1; }
        else {
          if (u === 12) { jumpUp(4.3); popEyes(0.6); }
          const air = s.jump < -1;
          T.L = air ? [0, 3] : [1, 20]; T.R = air ? [23, 3] : [22, 20]; T.legs = air ? "hop" : "stand";
          T.expr = air ? "excited" : "happy"; T.pop = air && s.vy < 0 ? 0.6 : 0;
          if (!air && u > 20 && X.landed == null) { X.landed = u; s.emphT = 14; }
        }
        break;
      }
      case "doubletake": { // glance at the slide, back at you, then WHIPS back with eyes out
        if (u < 22) { T.L = [5, 26]; T.R = [19, 26]; T.expr = "explain"; T.look = 1; T.headDx = 1; }
        else if (u < 34) { s.view = "front"; T.L = [4, 27]; T.R = [19, 27]; T.expr = "neutral"; }
        else if (u < 74) {
          s.view = "q"; s.facing = 1;
          if (u === 34) { popEyes(1.2); jumpUp(1.8); }
          T.pop = 1.15; T.expr = "shock"; T.L = [2, 20]; T.R = [24, 12]; T.headDx = 2; T.jit = u; T.lean = 1;
        } else { s.view = "front"; T.L = [3, 25]; T.R = [20, 25]; T.expr = "smug"; }
        break;
      }
      case "hop": {
        if (u === 4) jumpUp(2.7);
        T.L = [1, 7]; T.R = [22, 7]; T.expr = "excited";
        if (u === 6) s.emphT = 14;
        break;
      }
      case "peek": {
        if (X.phase === 0) {
          lowerPose(T);
          const sw = T.swing || 0; T.L = [4 - sw * 2.5, 27]; T.R = [19 + sw * 2.5, 27]; T.expr = "smug";
          if (!T.moving && !turning() && Math.abs(s.chrisX - 154) < 1) { X.phase = 1; X.t0 = u; turnTo("side", 1); }
        } else {
          const v = u - X.t0;
          T.L = [12, 22]; T.R = [22, 17]; T.lean = 3; T.headDx = 2;
          T.expr = v < 30 ? "surprised" : v < 70 ? "smug" : "happy";
          if (v === 60) s.emphT = 12;
          if (v > 95) X.t = X.dur;
        }
        break;
      }
      case "glasses": {
        const down = u > 18 && u < X.dur - 18;
        if (u === 19 || u === X.dur - 17) s.emphT = 6;
        s.glassesPos = down ? "eyes" : null;
        const reaching = (u > 6 && u < 20) || (u > X.dur - 20 && u < X.dur - 6);
        T.R = reaching ? [15, 2] : [17, 21]; T.L = [8, 22]; T.handOverFace = reaching ? "arm" : false;
        T.expr = down ? (Math.floor(u / 40) % 2 ? "reading" : "thinking") : "neutral";
        T.headDx = 1; T.look = 1;
        break;
      }
      case "trip": {
        if (u < 12) { s.chrisX = clamp(s.chrisX + 0.7 * X.dir, PACE_MIN - 10, PACE_NEAR); T.lean = 3; T.headDy = 1; T.legs = "stepA"; T.L = [-2, 16]; T.R = [25, 14]; T.expr = "surprised"; }
        else if (u < 34) { const w = Math.floor(u / 4) % 2; T.L = w ? [-1, 14] : [2, 20]; T.R = w ? [22, 20] : [25, 13]; T.expr = "surprised"; T.lean = 1; }
        else { T.L = [3, 27]; T.R = [15, 1]; T.handOverFace = "arm"; T.expr = "happy"; T.headDx = -1; }
        break;
      }
      case "wave": case "local_gates": {
        T.R = [22 + Math.sin(u / 4) * 2.5, 5]; T.L = [4, 27]; T.expr = u < 20 ? "surprised" : "happy"; T.headDx = 1;
        break;
      }
      case "you": {
        T.R = [15, 17]; T.L = [4, 27]; T.pointYou = true;
        T.expr = u < 34 ? "smug" : "excited"; T.headDy = u > 34 && u < 46 ? -1 : 0;
        if (u === 10 || u === 40) s.emphT = 12;
        break;
      }
      case "watch": {
        T.L = [12, 21]; T.R = [19, 27]; T.watch = true;
        T.expr = u < 50 ? "reading" : "surprised"; T.headDy = u < 50 ? 1 : 0;
        if (u === 52) s.emphT = 14;
        break;
      }
      case "local_quad": {
        const dx = X.tx - s.chrisX;
        if (Math.abs(dx) > 0.8 && !turning()) {
          const st = Math.sign(dx) * 1.1; s.chrisX += st; s.walkDist += 1.1; s.walkV = st;
          T.legs = ["stepA", "stand", "stepB", "stand"][Math.floor(s.walkDist / 3) % 4];
          T.L = [-1, 19]; T.R = [24, 19]; T.expr = "excited"; T.lean = 1;
        } else { s.walkV = 0; T.L = [3, 25]; T.R = [20, 25]; T.expr = "happy"; if (X.done == null) { X.done = u; s.emphT = 10; } }
        break;
      }
      case "local_claw": { T.L = [4, 27]; T.R = [19, 27]; T.headDx = 1; T.expr = u < 40 ? "surprised" : "happy"; break; }
      case "local_dish": { T.R = [15, 5]; T.handOverFace = "arm"; T.L = [5, 27]; T.headDy = -1; T.headDx = 1; T.expr = u < 50 ? "thinking" : "surprised"; break; }
      case "local_memchu": { T.L = [10, 24]; T.R = [13, 24]; T.headDy = -1; T.headDx = 1; T.expr = "happy"; break; }
      case "local_hewlett": { T.R = [24, 25]; T.L = [4, 27]; T.fingers = { side: "R", n: 1 }; T.expr = u < 40 ? "happy" : "excited"; if (u === 12) s.emphT = 12; break; }
      case "local_night": {
        T.headDy = -1; T.look = 1;
        if (u < 45) { T.expr = "thinking"; T.L = [4, 27]; T.R = [19, 27]; }
        else { T.expr = "surprised"; T.R = [21, 1]; T.L = [4, 27]; T.fingers = { side: "R", n: 1 }; }
        break;
      }
    }
    if (X.t >= X.dur) { s.special = null; s.glassesPos = null; s.low = null; s.beat = null; s.viewQueue = []; turnTo("front", s.facing); }
  }

  function moodTargets() {
    const s = state, t = s.moodT;
    const T = { L: REST.L, R: REST.R, lean: 0, headDx: 0, headDy: 0, expr: "neutral", legs: "stand", laser: false, stick: false, remote: false };
    switch (s.mood) {
      case "intro":
        T.R = [22 + Math.sin(t / 4) * 2.5, 6]; T.L = [3, 27];
        T.expr = "excited"; T.headDx = Math.round(Math.sin(t / 10));
        break;
      case "think":
        if (Math.floor(t / 90) % 3 === 2) { T.R = [15 + (Math.floor(t / 5) % 2), 1]; T.handOverFace = "arm"; T.headDx = 1; }
        else { T.R = [14, 16 + (Math.floor(t / 14) % 2)]; T.handOverFace = true; T.headDx = -1; }
        T.L = [4, 28]; T.expr = "thinking";
        break;
      case "cheer":
        T.R = [21 + Math.sin(t / 5) * 1.5, 4]; T.L = [2 - Math.sin(t / 5) * 1.5, 4];
        T.expr = Math.floor(t / 36) % 2 ? "happy" : "excited";
        if (t < 40) T.pop = 0.8;
        break;
      case "sad":
        T.R = [16, 29]; T.L = [8, 29]; T.headDy = t < 34 ? 0 : 1;
        T.expr = t < 34 ? "shock" : "sad";
        if (t < 34) { T.pop = 1.3; T.jit = t; T.L = [-1, 18]; T.R = [24, 18]; }
        T.slump = t >= 22; T.sweat = t >= 22;
        if (t > 120 && Math.floor(t / 80) % 2) { T.R = [15, 1]; T.handOverFace = "arm"; } // rubs the back of his head
        break;
      default: { // idle: breathing, glancing, weight shifts, sometimes hands on hips
        const breathe = Math.floor(t / 40) % 2;
        const cyc = t % 420;
        if (cyc > 240 && cyc < 330) { T.L = [3, 25]; T.R = [20, 25]; }
        else { T.L = [4, 28 - breathe * 0.5]; T.R = [19, 28 - breathe * 0.5]; }
        T.expr = cyc > 220 && cyc < 270 ? "smug" : cyc > 360 && cyc < 380 ? "happy" : "neutral";
        T.look = cyc > 120 && cyc < 160 ? -1 : cyc > 160 && cyc < 190 ? 1 : 0;
      }
    }
    return T;
  }

  // ------------------------------------------------ public api
  function bump(points) {
    const bx = Math.round(state.chrisX) + 16;
    state.block = { x: bx, y: 46, dy: -10, flash: 0, life: 170 };
    setTimeout(() => { jumpUp(3.4); popEyes(0.9); }, 120);
    setTimeout(() => {
      if (!state.block) return;
      state.block.dy = -4; state.block.flash = 18;
      state.coins.push({ x: state.block.x + 5, y: state.block.y - 10, vy: -1.5, life: 75, label: `+${points}` });
      for (let i = 0; i < 12; i++)
        state.sparks.push({ x: state.block.x + 8, y: state.block.y, vx: (Math.random() - .5) * 2.6, vy: -Math.random() * 2.2, life: 22 + Math.random() * 12 });
    }, 450);
  }
  function setLocation(name) {
    if (!LOCATIONS[name]) return;
    if (name === "sunset") name = "memchu";
    state.location = name;
    if (!bgCache[name]) bgCache[name] = LOCATIONS[name].bg();
    A.walkers = []; A.drops = []; A.cyclist = null;
  }
  setLocation("quad");

  function springs(T) {
    const s = state;
    s.popV += ((T.pop || 0) - s.pop) * 0.28; s.popV *= 0.74; s.pop += s.popV;        // boing
    s.syV += ((T.squat ? 0.84 : 1) - s.sy) * 0.32; s.syV *= 0.68; s.sy += s.syV;       // squash/stretch
    if (s.jump < -2 && s.vy < -1) s.sy = Math.max(s.sy, 1.06);
  }
  // draw the sprite buffer with squash & stretch, anchored at his feet
  function blitChris(target, img, ox, oy) {
    const sy = clamp(state.sy, 0.7, 1.3), sx = 1 + (1 - sy) * 0.9;
    if (Math.abs(sy - 1) < 0.02) { target.drawImage(img, ox, oy); return; }
    const footY = oy + (LH + MY) * S, midX = ox + OFF_W / 2;
    const dw = Math.round(OFF_W * sx), dh = Math.round(OFF_H * sy);
    target.drawImage(img, Math.round(midX - dw / 2), Math.round(footY - (LH + MY) * S * sy), dw, dh);
  }

  // ------------------------------------------------ TIME FREEZE
  // freeze(true): the world snaps to an icy duotone and stops dead. Only Chris keeps his colour,
  // stuck mid-gesture, and after a beat his eyes start darting around (he's trapped in it too);
  // as the guess timer runs out (state.urgency 1-2) they pop out and he sweats.
  const RAMP = ["#060b1e", "#122142", "#223f70", "#3f6ba4", "#76a7d8", "#b7dcf6", "#eaf8ff"].map(hex2rgb);
  const BAYER = [0, 0.5, 0.75, 0.25];
  function duotone(src) {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d"); x.drawImage(src, 0, 0);
    const img = x.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0, px = 0; i < d.length; i += 4, px++) {
      if (!d[i + 3]) continue;
      const l = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
      const k = clamp(Math.floor((l * 1.15 + (BAYER[(px % W & 1) + ((px / W | 0) & 1) * 2] - 0.4) * 0.16) * RAMP.length), 0, RAMP.length - 1);
      [d[i], d[i + 1], d[i + 2]] = RAMP[k];
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  const snapBack = document.createElement("canvas"); snapBack.width = W; snapBack.height = H;
  const snapFront = document.createElement("canvas"); snapFront.width = W; snapFront.height = H;
  const aura = document.createElement("canvas"); aura.width = OFF_W; aura.height = OFF_H;
  const auraCtx = aura.getContext("2d");

  function frozenFrame() {
    const s = state, z = s.fz; z.t++;
    const u = z.t;
    ctx.drawImage(z.back, 0, 0);
    // dust hanging in the air, barely drifting
    for (const m of z.motes) {
      m.x += m.vx; m.y += m.vy;
      rect(ctx, (u + m.ph) % 50 < 25 ? "#eaf8ff" : "#76a7d8", m.x, m.y, m.s, m.s);
    }
    // Chris: same pose, but the face is alive
    const a = { ...z.args, hands: z.hands };
    const T = { pop: 0, squat: false };
    if (u > 36) {
      const k = Math.floor((u - 36) / 22);
      a.look = [1, -1, 0, 1, -1, -1, 1, 0][k % 8];
      a.blink = (u - 36) % 97 < 5;
      a.expr = s.urgency ? "shock" : ["thinking", "surprised", "thinking", "smug"][Math.floor(u / 90) % 4];
      a.mouthOpen = s.urgency ? 1 : 0;
    }
    if (s.urgency) {
      T.pop = s.urgency > 1 ? 1.35 : 1.05; a.jit = u; a.sweat = u % 14 < 10;
      if (u % (s.urgency > 1 ? 12 : 26) === 0) popEyes(0.5);
    }
    s.popV += (T.pop - s.pop) * 0.28; s.popV *= 0.74; s.pop += s.popV;
    a.pop = s.pop;
    octx.clearRect(0, 0, OFF_W, OFF_H);
    drawChris(octx, a);
    // pale glow around him so he reads as the one coloured thing in a frozen world
    auraCtx.globalCompositeOperation = "source-over"; auraCtx.clearRect(0, 0, OFF_W, OFF_H);
    auraCtx.drawImage(off, 0, 0); auraCtx.globalCompositeOperation = "source-in";
    auraCtx.fillStyle = "#bfeaff"; auraCtx.fillRect(0, 0, OFF_W, OFF_H);
    ctx.globalAlpha = 0.35 + 0.2 * Math.sin(u / 9);
    for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) ctx.drawImage(aura, z.ox + dx, z.oy + dy);
    ctx.globalAlpha = 1;
    ctx.drawImage(off, z.ox, z.oy);
    ctx.drawImage(z.front, 0, 0);
    // the freeze shockwave rolling out from his head
    if (u < 30) {
      const r = u * 11, cx0 = z.ox + OFF_W / 2, cy0 = z.oy + (MY + 8) * S;
      ctx.globalAlpha = 1 - u / 30;
      for (let i = 0; i < 90; i++) { const th = (i / 90) * Math.PI * 2; rect(ctx, "#eaf8ff", cx0 + Math.cos(th) * r, cy0 + Math.sin(th) * r * 0.75, 3, 3); }
      ctx.globalAlpha = 1;
    }
    if (u < 6) { ctx.globalAlpha = (6 - u) / 6; rect(ctx, "#ffffff", 0, 0, W, H); ctx.globalAlpha = 1; }
    // a slow scan line and the odd glitch tear, like a paused tape
    const sy = (u * 1.5) % (H + 40) - 20; rect(ctx, "rgba(234,248,255,0.12)", 0, sy, W, 2);
    if (u % 113 < 3 || (s.urgency > 1 && u % 19 < 2)) {
      const ty = (u * 37) % (H - 12), th = 4 + (u % 7);
      ctx.drawImage(canvas, 0, ty, W, th, (u % 2 ? 3 : -3), ty, W, th);
    }
  }
  function freeze(on) {
    const s = state;
    if (on) { if (!s.frozen) s.freezeReq = true; return; }
    if (!s.frozen && !s.freezeReq) return;
    s.frozen = false; s.freezeReq = false; s.fz = null; s.thawT = 14; s.urgency = 0;
    // the ice shatters: shards fly off everywhere
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, v = rnd(1.2, 4);
      s.sparks.push({ x: rnd(20, W - 20), y: rnd(10, H - 20), vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 18 + Math.random() * 16, col: pick(["#eaf8ff", "#b7dcf6", "#76a7d8"]) });
    }
  }

  // ------------------------------------------------ frame loop
  function frame() {
    const s = state;
    s.t++;
    if (s.frozen) { frozenFrame(); requestAnimationFrame(frame); return; }
    const loc = LOCATIONS[s.location];
    if (s.mood !== s.prevMood) {
      s.moodT = 0; s.prevMood = s.mood; s.walkV = 0;
      s.low = null; s.head = null; s.special = null; s.glassesPos = null;
      if (s.mood === "talk") { s.beat = null; s.after = null; }
      else { s.beat = null; s.stick = 0; turnTo("front", s.facing); }
    }
    s.moodT++;

    if (s.jump < 0 || s.vy < 0) {
      s.vy += 0.22; s.jump += s.vy;
      if (s.jump >= 0) { if (s.vy > 1.4) { s.sy = Math.max(0.72, 1 - s.vy * 0.07); s.syV = 0; } s.jump = 0; s.vy = 0; }
    }
    if (s.mood === "cheer" && s.jump === 0 && s.vy === 0 && --s.hopT <= 0) { jumpUp(s.moodT < 60 ? 3.2 : 2.2); s.hopT = 30; }
    if (--s.nextBlink <= 0) { s.blinkT = 7; s.nextBlink = 150 + Math.floor(Math.random() * 150); if (Math.random() < 0.2) s.nextBlink = 18; }
    if (s.blinkT > 0) s.blinkT--;
    if (s.viewQueue.length && ++s.viewT >= 5) { const nv = s.viewQueue.shift(); s.view = nv.view; s.facing = nv.facing; s.viewT = 0; }

    if (s.mouthOpen && !s.lastMouth && s.closedFor > 14) s.emphT = 12;
    s.closedFor = s.mouthOpen ? 0 : s.closedFor + 1;
    s.lastMouth = s.mouthOpen;
    if (s.emphT > 0) s.emphT--;

    let T;
    if (s.mood === "talk") T = talkTargets();
    else T = moodTargets();

    // micro-motions layered on top (weight shift + glances) so nothing loops identically
    const M = s.micro;
    if (--M.glanceT <= 0) { M.glance = pick([-1, 0, 0, 1]); M.glanceT = Math.floor(rnd(50, 160)); }
    const shift = Math.sin(s.t / 97 + M.ph1) * 0.6 + Math.sin(s.t / 41 + M.ph2) * 0.3;
    if (!T.moving) T.lean = (T.lean || 0) + shift;
    if (T.look == null || T.look === 0) T.look = s.view === "front" ? M.glance : 0;

    for (const side of ["L", "R"]) {
      const h = s.hands[side], [tx, ty] = T[side];
      h.x += (tx - h.x) * 0.28; h.y += (ty - h.y) * 0.28;
    }
    s.lean += (T.lean - s.lean) * 0.2; s.headDx += (T.headDx - s.headDx) * 0.3; s.headDy += (T.headDy - s.headDy) * 0.4;
    if (!T.stick) s.stick = Math.max(0, s.stick - 0.15);
    springs(T);

    // ---------- draw world ----------
    ctx.drawImage(bgCache[s.location], 0, 0);
    ambientBack(ctx, A, s.location, s.t, s);
    loc.frame(ctx);

    if (s.block) {
      const b = s.block;
      if (b.dy < 0) b.dy = Math.min(0, b.dy + 0.6);
      if (b.flash > 0) b.flash--;
      if (--b.life <= 0) s.block = null;
      else if (b.life > 12 || b.life % 4 < 2) pBlock(ctx, b.x, Math.round(b.y + b.dy), b.flash > 0);
    }

    const capturing = s.freezeReq;
    // ---------- Chris ----------
    const cx = Math.round(s.chrisX), cy = GROUND - LH * S + Math.round(s.jump) + Math.round(T.bob || 0);
    const flip = s.view !== "front" && s.facing < 0;
    const legs = s.jump < 0 ? "hop" : T.legs;
    if (loc.shadow === "long") { for (let i = 0; i < 30; i++) rect(ctx, `rgba(60,20,40,${0.28 - i * 0.008})`, cx + 14 + i * 2, GROUND - 1, 3, 2); }
    else if (loc.shadow === "spot") { rect(ctx, "rgba(255,240,200,0.07)", cx - 8, GROUND - 3, 64, 4); rect(ctx, "#00000044", cx + 12, GROUND - 1, 24, 2); }
    else if (loc.shadow === "noon") { rect(ctx, "#00000040", cx + 14, GROUND - 1, 20, 2); }
    else { const sh = s.jump < -6 ? 16 : 24; rect(ctx, "#00000033", cx + 24 - sh / 2, GROUND - 1, sh, 2); }

    if (capturing) { const b = snapBack.getContext("2d"); b.clearRect(0, 0, W, H); b.drawImage(canvas, 0, 0); }
    octx.clearRect(0, 0, OFF_W, OFF_H);
    const rigArgs = {
      view: s.view, flip, legs, expr: T.expr, mouthOpen: s.mood === "talk" && s.mouthOpen,
      blink: s.blinkT > 0, emph: s.emphT > 0, lean: Math.round(s.lean), headDx: Math.round(s.headDx), headDy: Math.round(s.headDy),
      hands: s.hands, slump: T.slump, sweat: T.sweat && Math.floor(s.t / 20) % 3 !== 0, remote: T.remote,
      handOverFace: T.handOverFace, look: T.look || 0, mug: T.mug, steam: T.steam, fingers: T.fingers,
      outfit: s.outfit, glassesPos: s.glassesPos, thumb: T.thumb, pointYou: T.pointYou, watch: T.watch,
      pop: s.pop, jit: T.jit,
    };
    const rig = drawChris(octx, rigArgs);
    if (loc.tint) { octx.globalCompositeOperation = "source-atop"; octx.fillStyle = loc.tint; octx.fillRect(0, 0, OFF_W, OFF_H); octx.globalCompositeOperation = "source-over"; }
    const ox = cx - MX * S, oy = cy - MY * S;
    blitChris(ctx, off, ox, oy);

    const hlx = flip ? LW - rig.hand.x : rig.hand.x;
    const hand = { x: ox + (hlx + MX) * S, y: oy + (rig.hand.y + MY) * S };
    if (s.stick > 0 && s.stickTip) {
      const tx = hand.x + (s.stickTip.x - hand.x) * s.stick, ty = hand.y + (s.stickTip.y - hand.y) * s.stick;
      line(ctx, "#2a2a34", hand.x, hand.y + 1, tx, ty + 1);
      line(ctx, "#d8dbe6", hand.x, hand.y, tx, ty);
      rect(ctx, "#1a1020", Math.round(hand.x) - 1, Math.round(hand.y) - 1, 4, 3);
      rect(ctx, "#ff4a4a", Math.round(tx) - 1, Math.round(ty) - 1, 2, 2);
    }
    const showLaser = s.mood === "talk" && T.laser && s.laser;
    if (showLaser) {
      const L = s.laser;
      const ex = SCREEN.x - 4, ey = clamp(hand.y + (L.y - hand.y) * ((ex - hand.x) / Math.max(1, L.x - hand.x)), SCREEN.y, SCREEN.y + SCREEN.h);
      ctx.globalAlpha = 0.45; line(ctx, "#ff3030", hand.x + 2, hand.y - 2, ex, ey, 2); ctx.globalAlpha = 1;
    }
    if (laserEl) {
      if (showLaser) {
        laserEl.classList.remove("hidden");
        laserEl.style.left = (s.laser.x / W * 100).toFixed(3) + "%";
        laserEl.style.top = (s.laser.y / H * 100).toFixed(3) + "%";
      } else laserEl.classList.add("hidden");
    }
    if (s.mood === "think") thought(ctx, cx + 36, cy - 4);

    if (capturing) {
      const f = snapFront.getContext("2d"); f.clearRect(0, 0, W, H);
      ambientFront(f, A, s.location, s.t, s); ctx.drawImage(snapFront, 0, 0);
      const R = rng(s.t);
      s.fz = {
        t: 0, ox, oy, args: { ...rigArgs, mouthOpen: rigArgs.mouthOpen ? 2 : 0 },
        hands: { L: { ...s.hands.L }, R: { ...s.hands.R } },
        back: duotone(snapBack), front: duotone(snapFront),
        motes: Array.from({ length: 46 }, () => ({ x: R() * W, y: R() * GROUND, vx: (R() - 0.5) * 0.03, vy: (R() - 0.5) * 0.02, ph: R() * 50 | 0, s: R() < 0.2 ? 2 : 1 })),
      };
      s.freezeReq = false; s.frozen = true; s.pop = 0; s.popV = 0;
    } else ambientFront(ctx, A, s.location, s.t, s);

    for (const c of s.coins) {
      c.y += c.vy; c.vy = Math.min(c.vy + 0.05, 0); c.life--;
      const w = [6, 4, 2, 4][Math.floor(s.t / 4) % 4];
      rect(ctx, "#c98a12", c.x + (6 - w) / 2, Math.round(c.y), w, 8);
      rect(ctx, "#ffd34e", c.x + (6 - w) / 2 + 1, Math.round(c.y) + 1, Math.max(w - 2, 1), 6);
      if (c.label) {
        ctx.font = '8px "Press Start 2P", monospace'; ctx.textAlign = "center";
        const ly = Math.round(c.y) - 4;
        ctx.fillStyle = "#1a1020"; ctx.fillText(c.label, c.x + 4, ly + 1);
        ctx.fillStyle = "#ffd34e"; ctx.fillText(c.label, c.x + 3, ly);
      }
    }
    s.coins = s.coins.filter((c) => c.life > 0);
    for (const p of s.sparks) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.08; p.life--;
      rect(ctx, p.col ? p.col : p.life % 6 < 3 ? "#ffffff" : "#ffd34e", Math.round(p.x), Math.round(p.y), p.col ? 3 : 2, p.col ? 3 : 2);
    }
    s.sparks = s.sparks.filter((p) => p.life > 0);
    if (s.thawT > 0) { ctx.globalAlpha = s.thawT / 14 * 0.7; rect(ctx, "#eaf8ff", 0, 0, W, H); ctx.globalAlpha = 1; s.thawT--; }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // match the real Chris's clothes from the lecture camera: { shirt, pattern: solid|plaid|polo, pants, glasses }
  function setOutfit(o = {}) { state.outfit = makeOutfit(o); }
  const api = {
    state, bump, setLocation, setOutfit, freeze,
    mimic: (m) => { state.mim = m; },
    _beat: (type, arg) => {
      state.mood = "talk"; state.prevMood = "talk"; state.special = null;
      if (SPECIALS.includes(type) || type.startsWith("local")) startSpecial(type);
      else if (LOWER.some(([n]) => n === type)) newLower(type);
      else startBeat(type, arg);
    },
  };
  window.__scene = api; // debug hook for tests
  return api;
}
