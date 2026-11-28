// Lab page: hand-drawn SVG charts of ChrisGPT's results (no chart libraries).
const $ = (id) => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";
const C = { gold: "#ffd34e", cardinal: "#d83a44", green: "#4fe07a", soft: "#c9d0ee", muted: "#8890b5",
  blue: "#5f6ea8", sky: "#9fb2ff", grid: "#262c45", axis: "#3a4262", bg: "#0f1324" };
const fmt = (n, d = 2) => Number(n).toFixed(d);
const fmtInt = (n) => Math.round(n).toLocaleString();
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const get = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });

function svg(w, h) {
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", `0 0 ${w} ${h}`);
  s.setAttribute("width", w); s.setAttribute("height", h);
  s.setAttribute("shape-rendering", "crispEdges");
  return s;
}
function el(parent, tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  parent.appendChild(e);
  return e;
}
const widthOf = (node) => Math.max(300, Math.floor(node.clientWidth));
const tip = $("tip");
function showTip(e, html) {
  tip.innerHTML = html; tip.classList.remove("hidden");
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = x + "px"; tip.style.top = e.clientY - 40 + "px";
}
const hideTip = () => tip.classList.add("hidden");

// ---------------- 02 · model comparison (dot + 95% CI whisker) ----------------
const NICE = {
  "Unigram + Laplace (L14)": ["Word frequency only", "Laplace smoothing, no context (L14)"],
  "4-gram, fixed mixture fit by EM": ["4-gram, fixed blend", "mixing weights fit by EM"],
  "4-gram Dirichlet, empirical Bayes": ["4-gram Dirichlet", "α chosen by Bayesian evidence (Dirichlet-multinomial)"],
  "4-gram Dirichlet, held-out alpha": ["4-gram Dirichlet", "α chosen by held-out likelihood"],
  "4-gram Witten-Bell (alpha = beta*T(h))": ["4-gram Witten-Bell ★ ChrisGPT", "Dirichlet with α = β·T(h)"],
};
function drawCompare(m) {
  const box = $("compare-chart"); box.innerHTML = "";
  const rows = [...m.models].sort((a, b) => a.bits_per_word - b.bits_per_word);
  const W = widthOf(box), narrow = W < 620, rowH = 60, top = 6, bottom = 46, left = 12, right = 16;
  const H = top + rows.length * rowH + bottom;
  const lo = 6.0, hi = 8.6;
  const x = (v) => left + ((v - lo) / (hi - lo)) * (W - left - right);
  const s = svg(W, H);
  for (let v = 6.0; v <= hi + 1e-9; v += 0.5) {
    el(s, "line", { x1: x(v), x2: x(v), y1: top, y2: H - bottom + 6, class: "grid" });
    el(s, "text", { x: x(v), y: H - bottom + 24, "text-anchor": "middle", class: "tick-label" }, fmt(v, 1));
  }
  el(s, "text", { x: (left + W - right) / 2, y: H - 8, "text-anchor": "middle", class: "axis-label" },
    narrow ? "bits/word · lower = better" : "bits per word (lower = better) · axis starts at 6.0");
  rows.forEach((r, i) => {
    const y0 = top + i * rowH, cy = y0 + 38;
    const best = i === 0, col = best ? C.gold : C.sky;
    const [title, sub] = NICE[r.name] || [r.name, ""];
    const t = el(s, "text", { x: left, y: y0 + 16, fill: best ? C.gold : "#eef1ff", style: "font-size:18px" });
    el(t, "tspan", {}, title);
    if (!narrow && sub) el(t, "tspan", { fill: C.muted, style: "font-size:16px" }, `  ·  ${sub}`);
    // wide: value on the title line; narrow: value under it, beside the whisker
    const vx = narrow ? Math.max(x(r.ci95[1]) + 12, 0) : W - right;
    const anchor = narrow && vx > W - 150 ? "end" : narrow ? "start" : "end";
    el(s, "text", { x: anchor === "end" ? (narrow ? x(r.ci95[0]) - 12 : W - right) : vx, y: narrow ? cy + 6 : y0 + 16,
      "text-anchor": anchor, fill: best ? C.gold : C.soft, style: "font-size:17px" },
      `${fmt(r.bits_per_word)} bits · ppl ${fmt(r.perplexity, 0)}`);
    el(s, "line", { x1: x(r.ci95[0]), x2: x(r.ci95[1]), y1: cy, y2: cy, stroke: col, "stroke-width": 3 });
    for (const v of r.ci95) el(s, "line", { x1: x(v), x2: x(v), y1: cy - 7, y2: cy + 7, stroke: col, "stroke-width": 3 });
    el(s, "rect", { x: x(r.bits_per_word) - 7, y: cy - 7, width: 14, height: 14, fill: best ? C.gold : C.blue, stroke: "#0d1020", "stroke-width": 2 });
  });
  box.appendChild(s);
}
function compareText(m) {
  const best = m.models.find((r) => r.p_wittenbell_better == null);
  const uni = m.models.find((r) => r.name.startsWith("Unigram"));
  const others = m.models.filter((r) => r !== best);
  const minP = Math.min(...others.map((r) => r.p_wittenbell_better));
  $("compare-lede").innerHTML = `Five models, trained on the same <b>${fmtInt(m.train_words)}</b> words and graded on
    <b>${fmtInt(m.test_words)}</b> words from ${m.test_lectures.length} lectures none of them saw
    (Lectures <b>${m.test_lectures.map((l) => +l.slice(1)).join(", ")}</b>).`;
  $("compare-callouts").innerHTML = `
    <div class="callout panel"><span class="big">${fmt(best.bits_per_word)} bits</span>ChrisGPT's average surprise per word
      on unseen lectures: as unsure as choosing among <b>${Math.round(best.perplexity)}</b> words, down from <b>${Math.round(uni.perplexity)}</b> with word frequency alone.</div>
    <div class="callout panel"><span class="big">${Math.round(minP * 100)}%</span>of <b>2,000</b> bootstrap resamples of the test sentences
      have Witten-Bell beating <b>every</b> other model (L16). The win is not luck of the draw.</div>
    <div class="callout panel"><span class="big">α = β·T(h)</span>The Bayesian Dirichlet with one fixed prior strength loses. Letting
      the prior's strength grow with how <b>many different words</b> follow a phrase wins. That's Witten-Bell, read as a Dirichlet prior.</div>`;
}

// ---------------- 03 · scaling law ----------------
function drawScaling(sc) {
  const box = $("scaling-chart"); box.innerHTML = "";
  const W = widthOf(box), H = Math.round(Math.min(380, Math.max(280, W * 0.55)));
  const L = 52, R = 18, T = 14, B = 50;
  const xlo = 4, xhi = 7, ylo = 4.5, yhi = 8.0;
  const x = (n) => L + ((Math.log10(n) - xlo) / (xhi - xlo)) * (W - L - R);
  const y = (b) => T + (1 - (b - ylo) / (yhi - ylo)) * (H - T - B);
  const s = svg(W, H);
  for (let e = xlo; e <= xhi; e++) {
    el(s, "line", { x1: x(10 ** e), x2: x(10 ** e), y1: T, y2: H - B, class: "grid" });
    el(s, "text", { x: x(10 ** e), y: H - B + 20, "text-anchor": "middle", class: "tick-label" },
      { 4: "10k", 5: "100k", 6: "1M", 7: "10M" }[e]);
  }
  for (let v = 5; v <= 8; v += 1) {
    el(s, "line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" });
    el(s, "text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", class: "tick-label" }, v);
  }
  el(s, "line", { x1: L, x2: L, y1: T, y2: H - B, class: "axis" });
  el(s, "line", { x1: L, x2: W - R, y1: H - B, y2: H - B, class: "axis" });
  el(s, "text", { x: (L + W - R) / 2, y: H - 10, "text-anchor": "middle", class: "axis-label" }, W < 520 ? "training words (log)" : "words of Chris heard in training (log scale)");
  el(s, "text", { x: 14, y: (T + H - B) / 2, "text-anchor": "middle", class: "axis-label", transform: `rotate(-90 14 ${(T + H - B) / 2})` }, "bits / word");
  const { a, b, c } = sc.fit;
  // irreducible line
  el(s, "line", { x1: L, x2: W - R, y1: y(c), y2: y(c), stroke: C.cardinal, "stroke-width": 2, "stroke-dasharray": "6 5" });
  el(s, "text", { x: W - R - 4, y: y(c) - 8, "text-anchor": "end", fill: C.cardinal, style: "font-weight:700" },
    W < 520 ? `irreducible ≈ ${fmt(c, 1)} bits` : `irreducible ≈ ${fmt(c, 1)} bits (95% CI ${fmt(sc.ci95.c[0], 1)}–${fmt(sc.ci95.c[1], 1)})`);
  // fitted curve: solid over the data, dashed extrapolation
  const maxN = Math.max(...sc.runs.map((r) => r.words));
  const path = (n0, n1) => {
    let d = "";
    for (let i = 0; i <= 80; i++) {
      const n = 10 ** (Math.log10(n0) + (i / 80) * (Math.log10(n1) - Math.log10(n0)));
      d += `${i ? "L" : "M"}${x(n).toFixed(1)},${y(a * n ** -b + c).toFixed(1)}`;
    }
    return d;
  };
  el(s, "path", { d: path(10 ** xlo, maxN), fill: "none", stroke: C.gold, "stroke-width": 3, "shape-rendering": "geometricPrecision" });
  el(s, "path", { d: path(maxN, 10 ** xhi), fill: "none", stroke: C.gold, "stroke-width": 3, "stroke-dasharray": "4 6", "shape-rendering": "geometricPrecision" });
  // runs
  for (const r of sc.runs) {
    const p = el(s, "rect", { x: x(r.words) - 5, y: y(r.bits) - 5, width: 10, height: 10, fill: C.sky, stroke: "#0d1020", "stroke-width": 2 });
    p.addEventListener("mousemove", (e) => showTip(e, `${r.lectures} lecture${r.lectures > 1 ? "s" : ""} · ${fmtInt(r.words)} words → <b style="color:${C.gold}">${fmt(r.bits)} bits</b>`));
    p.addEventListener("mouseleave", hideTip);
  }
  // predictions
  for (const [n, v] of Object.entries(sc.predict_bits_at)) {
    if (+n < maxN) continue;
    if (W < 520) { el(s, "rect", { x: x(+n) - 6, y: y(v) - 6, width: 12, height: 12, fill: C.bg, stroke: C.gold, "stroke-width": 2 }); continue; }
    el(s, "rect", { x: x(+n) - 6, y: y(v) - 6, width: 12, height: 12, fill: C.bg, stroke: C.gold, "stroke-width": 2 });
    el(s, "text", { x: x(+n) + (+n >= 1e7 ? -10 : 10), y: y(v) - 12, "text-anchor": +n >= 1e7 ? "end" : "start", fill: C.gold, style: "font-size:12px" }, `${fmt(v)} predicted`);
  }
  const f = el(s, "text", { x: L + 12, y: T + 20, fill: C.gold, style: "font-size:20px" });
  el(f, "tspan", {}, `L(N) = ${fmt(a, 1)} · N`);
  el(f, "tspan", { dy: -8, style: "font-size:15px" }, `−${fmt(b)}`);
  el(f, "tspan", { dy: 8 }, ` + ${fmt(c)}`);
  box.appendChild(s);
}
function scalingFacts(sc) {
  const { b, c } = sc.fit;
  const p = sc.predict_bits_at;
  $("scaling-facts").innerHTML = `
    <div class="fact panel"><div class="k">LEARNING-RATE EXPONENT</div><div class="v">b = ${fmt(b)}</div>
      <p>95% CI <b>${fmt(sc.ci95.b[0])}–${fmt(sc.ci95.b[1])}</b>. Doubling the lectures cuts the reducible part of the error by
      <b>${Math.round((1 - 2 ** -b) * 100)}%</b>.</p></div>
    <div class="fact panel"><div class="k">IRREDUCIBLE SURPRISE</div><div class="v">c ≈ ${fmt(c, 1)} bits</div>
      <p>How unpredictable Chris stays for this kind of model even with unlimited lectures (95% CI <b>${fmt(sc.ci95.c[0], 1)}–${fmt(sc.ci95.c[1], 1)}</b>).
      Fit by least squares; CIs from <b>500</b> bootstrap resamples of the runs (L16).</p></div>
    <div class="fact panel"><div class="k">EXTRAPOLATION</div><div class="v">${fmt(p["1000000"], 1)} → ${fmt(p["10000000"], 1)}</div>
      <p>Predicted bits/word at <b>1M</b> words (≈<b>80</b> lectures) and <b>10M</b>. Same power-law shape as the scaling laws behind GPT-style models.</p></div>`;
}

// ---------------- 04 · concept effect ----------------
function drawConcepts(su) {
  $("concept-headline").innerHTML = `
    <div><div class="v">${su.lectures_with_positive_gap}/${su.n}</div><div class="k">lectures where ChrisGPT is more surprised right after a new key term appears</div></div>
    <div><div class="v">+${fmt(su.mean_gap_bits)} bits</div><div class="k">average extra surprise per word in those 20 seconds</div></div>
    <div><div class="v">p = ${su.sign_test_p.toExponential(1).split("e")[0]}×10<sup>${+su.sign_test_p.toExponential(1).split("e")[1]}</sup></div><div class="k">sign test across lectures: if there were no effect, this split would almost never happen</div></div>`;
  const box = $("concept-chart"); box.innerHTML = "";
  const rows = su.lectures;
  const W = widthOf(box), H = 270, L = 52, R = 14, T = 18, B = 46;
  const ylo = -0.2, yhi = 1.8;
  const x = (i) => L + ((i + 0.5) / rows.length) * (W - L - R);
  const y = (v) => T + (1 - (v - ylo) / (yhi - ylo)) * (H - T - B);
  const s = svg(W, H);
  for (let v = 0; v <= 1.6 + 1e-9; v += 0.4) {
    el(s, "line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "axis" : "grid" });
    el(s, "text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", class: "tick-label" }, (v > 0 ? "+" : "") + fmt(v, 1));
  }
  el(s, "text", { x: 14, y: (T + H - B) / 2, "text-anchor": "middle", class: "axis-label", transform: `rotate(-90 14 ${(T + H - B) / 2})` }, "extra bits/word");
  el(s, "text", { x: (L + W - R) / 2, y: H - 8, "text-anchor": "middle", class: "axis-label" }, "lecture number");
  rows.forEach((r, i) => {
    const sig = r.p < 0.05;
    el(s, "line", { x1: x(i), x2: x(i), y1: y(0), y2: y(r.gap), stroke: sig ? C.gold : C.blue, "stroke-width": 2 });
    el(s, "rect", { x: x(i) - 6, y: y(r.gap) - 6, width: 12, height: 12, fill: sig ? C.gold : C.blue, stroke: "#0d1020", "stroke-width": 2 });
    if (W > 560 || i % 2 === 0) el(s, "text", { x: x(i), y: H - B + 18, "text-anchor": "middle", class: "tick-label" }, r.num);
    const hit = el(s, "rect", { x: x(i) - 12, y: T, width: 24, height: H - T - B, fill: "transparent" });
    hit.addEventListener("mousemove", (e) => showTip(e, `L${r.num} ${esc(r.title)} · <b style="color:${C.gold}">${r.gap > 0 ? "+" : ""}${fmt(r.gap)} bits</b> · p = ${fmt(r.p, 3)}`));
    hit.addEventListener("mouseleave", hideTip);
    hit.addEventListener("click", () => { selectLecture(r.id); $("map").scrollIntoView({ behavior: "smooth" }); });
  });
  box.appendChild(s);
}

// ---------------- 05 · surprise map ----------------
const lecCache = new Map();
let current = null;
async function selectLecture(id) {
  document.querySelectorAll("#lec-picker button").forEach((b) => {
    b.classList.toggle("on", b.dataset.id === id);
    b.setAttribute("aria-selected", b.dataset.id === id);
  });
  if (!lecCache.has(id)) lecCache.set(id, await get(`lectures/${id}.json`));
  current = lecCache.get(id);
  drawMap(current);
}
function cleanPeaks(d) {
  const ps = d.peaks.filter((p) => p.text.split(" ").length >= 12).sort((a, b) => a.t - b.t);
  const out = [];
  for (const p of ps) {
    const last = out[out.length - 1];
    if (last && p.t - last.t2 <= 60) { // neighbouring 30 s bins = one moment
      last.t2 = p.t; last.text += " " + p.text;
      if (p.bits > last.bits) last.bits = p.bits;
    } else out.push({ ...p, t2: p.t });
  }
  return out;
}
function drawMap(d) {
  const peaks = cleanPeaks(d);
  $("map-title").textContent = `LECTURE ${d.num} · ${d.title.toUpperCase()}`;
  $("map-sub").textContent = `${d.date} · ${Math.round((d.bits.length * d.bin_s) / 60)} minutes · average ${fmt(d.mean_bits)} bits/word`;
  const ct = d.concept_test;
  $("map-stat").innerHTML = `Right after a key term first appears: <b>${fmt(ct.mean_after_first_mention)} bits/word</b> vs
    ${fmt(ct.lecture_mean)} on average (permutation p = ${fmt(ct.p_value, 3)}).`;
  const box = $("map-chart"); box.innerHTML = "";
  const n = d.bits.length;
  const vals = d.bits.filter((v) => v != null);
  const W = widthOf(box), H = Math.round(Math.min(360, Math.max(260, W * 0.36)));
  const L = 48, R = 14, T = 78, B = 44;
  const ylo = Math.floor(Math.min(...vals) * 2) / 2 - 0.25, yhi = Math.ceil(Math.max(...vals) * 2) / 2 + 0.25;
  const mins = (n * d.bin_s) / 60;
  const x = (m) => L + (m / mins) * (W - L - R);
  const y = (v) => T + (1 - (v - ylo) / (yhi - ylo)) * (H - T - B);
  const s = svg(W, H);
  for (let v = Math.ceil(ylo); v <= yhi; v += 1) {
    el(s, "line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" });
    el(s, "text", { x: L - 8, y: y(v) + 4, "text-anchor": "end", class: "tick-label" }, v);
  }
  const step = mins > 60 ? 15 : 10;
  for (let m = 0; m <= mins; m += step) {
    el(s, "line", { x1: x(m), x2: x(m), y1: T, y2: H - B, class: "grid" });
    el(s, "text", { x: x(m), y: H - B + 18, "text-anchor": "middle", class: "tick-label" }, `${m}m`);
  }
  el(s, "text", { x: (L + W - R) / 2, y: H - 6, "text-anchor": "middle", class: "axis-label" }, "minutes into the lecture");
  el(s, "text", { x: 12, y: (T + H - B) / 2, "text-anchor": "middle", class: "axis-label", transform: `rotate(-90 12 ${(T + H - B) / 2})` }, "bits / word");
  // stepped area
  let area = "", line = "", open = false;
  d.bits.forEach((v, i) => {
    const xa = x((i * d.bin_s) / 60), xb = x(((i + 1) * d.bin_s) / 60);
    if (v == null) { if (open) { area += `L${xa},${y(ylo)}Z`; open = false; } return; }
    if (!open) { area += `M${xa},${y(ylo)}L${xa},${y(v)}`; line += `M${xa},${y(v)}`; open = true; }
    else { area += `L${xa},${y(v)}`; line += `L${xa},${y(v)}`; }
    area += `L${xb},${y(v)}`; line += `L${xb},${y(v)}`;
    if (i === n - 1) area += `L${xb},${y(ylo)}Z`;
  });
  if (open && !area.endsWith("Z")) area += `L${x(mins)},${y(ylo)}Z`;
  el(s, "path", { d: area, fill: "#5f6ea844" });
  el(s, "path", { d: line, fill: "none", stroke: C.sky, "stroke-width": 2 });
  el(s, "line", { x1: L, x2: W - R, y1: y(d.mean_bits), y2: y(d.mean_bits), stroke: C.soft, "stroke-width": 2, "stroke-dasharray": "6 5" });
  el(s, "text", { x: W - R - 4, y: y(d.mean_bits) + 16, "text-anchor": "end", class: "tick-label" }, `lecture average ${fmt(d.mean_bits)}`);
  el(s, "line", { x1: L, x2: L, y1: T, y2: H - B, class: "axis" });
  el(s, "line", { x1: L, x2: W - R, y1: H - B, y2: H - B, class: "axis" });
  // key-term first mentions: ticks with staggered labels above the plot
  const terms = d.key_terms.filter((t) => t.first_s > 0).slice(0, W < 600 ? 5 : 8)
    .map((t) => ({ ...t, m: (t.first_s - d.start) / 60 })).sort((a, b) => a.m - b.m);
  const lanes = [-1e9, -1e9, -1e9];
  terms.forEach((t) => {
    const tx = x(t.m);
    const wpx = t.w.length * 8.5 + 14;
    const lane = lanes.findIndex((end) => tx > end + 6);
    const ly = 18 + Math.max(lane, 0) * 20;
    el(s, "line", { x1: tx, x2: tx, y1: lane < 0 ? T : ly + 4, y2: H - B, stroke: C.green, "stroke-width": 1, "stroke-dasharray": "2 3", opacity: 0.8 });
    if (lane < 0) return; // no room for the label; the tick still marks the moment
    lanes[lane] = tx + wpx;
    el(s, "rect", { x: tx - 3, y: ly + 1, width: 6, height: 6, fill: C.green });
    el(s, "text", { x: tx + 7, y: ly + 9, fill: C.green, style: "font-size:16px" }, t.w);
  });
  // numbered peaks
  peaks.forEach((p, k) => {
    const m = ((p.t + p.t2) / 2 - d.start) / 60 + d.bin_s / 120;
    const px = x(m), py = y(p.bits);
    el(s, "rect", { x: px - 9, y: py - 24, width: 18, height: 18, fill: C.gold, stroke: "#0d1020", "stroke-width": 2 });
    el(s, "text", { x: px, y: py - 9, "text-anchor": "middle", fill: "#10131f", style: "font-size:17px" }, k + 1);
  });
  // hover readout
  const cursor = el(s, "line", { x1: 0, x2: 0, y1: T, y2: H - B, stroke: C.gold, "stroke-width": 1, opacity: 0 });
  const hit = el(s, "rect", { x: L, y: T, width: W - L - R, height: H - T - B, fill: "transparent" });
  hit.addEventListener("mousemove", (e) => {
    const r = s.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const m = ((px - L) / (W - L - R)) * mins;
    const i = Math.max(0, Math.min(n - 1, Math.floor((m * 60) / d.bin_s)));
    cursor.setAttribute("x1", px); cursor.setAttribute("x2", px); cursor.setAttribute("opacity", 0.7);
    const v = d.bits[i];
    showTip(e, `${mmss(i * d.bin_s)}–${mmss((i + 1) * d.bin_s)} · ${v == null ? "no speech" : `<b style="color:${C.gold}">${fmt(v)} bits/word</b>`}`);
  });
  hit.addEventListener("mouseleave", () => { cursor.setAttribute("opacity", 0); hideTip(); });
  box.appendChild(s);

  $("map-terms").innerHTML = `<span style="background:none;box-shadow:none;color:${C.muted};padding-left:0">KEY TERMS (KL)</span>` +
    d.key_terms.map((t) => `<span>${esc(t.w)}<b>×${t.count}</b></span>`).join("");
  $("map-peaks").innerHTML = peaks.map((p, k) => `
    <article class="peak panel"><span class="t">#${k + 1} · ${mmss(p.t - d.start)}</span><span class="b">${fmt(p.bits)} BITS</span>
      <p>${esc(p.text.length > 260 ? p.text.slice(0, 260).replace(/\s+\S*$/, "") : p.text)}</p></article>`).join("");
}

// ---------------- boot ----------------
async function main() {
  const [models, scaling, surprise] = await Promise.all([get("results/models.json"), get("results/scaling.json"), get("results/surprise.json")]);
  let trainWords = 277418, lectures = surprise.n;
  try {
    const idx = await get("days/index.json");
    const day = await get(`days/${idx.days.at(-1)}.json`);
    trainWords = day.stats?.train_words || trainWords; lectures = day.stats?.lectures || lectures;
  } catch {}
  const best = models.models.find((r) => r.p_wittenbell_better == null);
  $("hero-words").textContent = fmtInt(trainWords);
  $("beta").textContent = best.beta ?? 4;
  $("hero-stats").innerHTML = [
    [lectures, "lectures of Chris"], [`${Math.round(trainWords / 1000)}k`, "words, all from scratch"],
    [fmt(best.bits_per_word), "bits/word on unseen lectures"], [`${surprise.lectures_with_positive_gap}/${surprise.n}`, "lectures: surprise spikes at new concepts"],
  ].map(([v, k]) => `<div class="stat panel"><div class="v">${v}</div><div class="k">${k}</div></div>`).join("");

  const draw = () => { drawCompare(models); drawScaling(scaling); drawConcepts(surprise); if (current) drawMap(current); };
  compareText(models); scalingFacts(scaling);
  $("lec-picker").innerHTML = surprise.lectures.map((l) =>
    `<button role="tab" data-id="${l.id}" title="${esc(l.title)}">L${l.num}${l.p < 0.05 ? " ★" : ""}</button>`).join("");
  $("lec-picker").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) selectLecture(b.dataset.id); });
  draw();
  // deep link: lab#L14 opens that lecture's surprise map (used by study mode)
  const want = location.hash.replace("#", "");
  const start = surprise.lectures.some((l) => l.id === want) ? want : surprise.lectures.some((l) => l.id === "L18") ? "L18" : surprise.lectures[0].id;
  await selectLecture(start);
  if (want && start === want) document.getElementById("map")?.scrollIntoView();
  let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(draw, 120); });
}
main().catch((e) => { console.error(e); document.querySelector(".lab-main").insertAdjacentHTML("afterbegin", `<p class="lede">Couldn't load results: ${esc(e.message)}</p>`); });
