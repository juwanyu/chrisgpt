import { startBootFx } from "./bootfx.js";
import { makeScene } from "./scene.js";
import { sfx, sound } from "./sfx.js";
import { scoreGuess, normalize, TIERS, meaningPts, MEANING_MAX, MEANING_N, wordValue, VALUE_MAX, VALUE_MIN, VALUE_PER_BIT } from "./scoring.js";
import { getBoard, submitScore, logGuess, logQuiz, quizStats } from "./api.js";

const $ = (id) => document.getElementById(id);
const cam = $("cam"), camReveal = $("cam-reveal");
const video = $("clip"), reveal = $("reveal"), caption = $("caption"), statusEl = $("status");
const scene = makeScene($("world"), { laser: $("laser") });

// one Stanford place per round: a day on campus, morning to midnight
const PLACES = [
  ["quad", "MAIN QUAD · 9 AM"], ["claw", "WHITE PLAZA · NOON"], ["gates", "GATES CS · 2 PM"],
  ["hewlett", "HEWLETT 200 · 3 PM"], ["dish", "THE DISH · 5 PM"], ["memchu", "MEMORIAL CHURCH · SUNSET"],
  ["night", "HOOVER TOWER · MIDNIGHT"],
];
const GUESS_S = 10; // seconds to type your guess once the clip stops
const tierLetter = { EASY: "E", MEDIUM: "M", HARD: "H", IMPOSSIBLE: "!" };

const uuid = () => crypto.randomUUID?.() ||
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
const PLAYER = (/^[0-9a-f-]{36}$/.test(localStorage.getItem("chrisgpt.player") || "") && localStorage.getItem("chrisgpt.player")) || (() => {
  const id = uuid();
  localStorage.setItem("chrisgpt.player", id);
  return id;
})();

let day, rounds = [], idx = 0, total = 0, results = [];
let controls = [], glossary = {}, recallResults = [];
let phase = "title", wordEls = [], blankEl, input, raf, timerRaf, guessStart = 0;

// ---------- small helpers ----------
const fmtInt = (n) => Math.round(n).toLocaleString();
const fmtP = (p) => (p >= 0.995 ? ">99%" : p >= 0.01 ? Math.round(p * 100) + "%" : p >= 0.001 ? (p * 100).toFixed(1) + "%" : "1 in " + fmtInt(1 / p));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const outguessed = () => results.filter((x) => x?.outguessed).length;
const maxPoints = () => rounds.reduce((s, r) => s + wordValue(r), 0);
const fmtBits = (b) => (b < 10 ? b.toFixed(1) : Math.round(b));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add("hidden"), 2200);
}

// ---------- pixel-blinds transition ----------
$("wipe").innerHTML = "<i></i>".repeat(16);
$("wipe").querySelectorAll("i").forEach((el, k) => (el.style.animationDelay = `${(k % 2 ? 15 - k : k) * 0.012}s`));
function wipe(mid) {
  return new Promise((done) => {
    const w = $("wipe");
    w.className = "wipe cover";
    setTimeout(() => {
      mid?.();
      w.className = "wipe uncover";
      setTimeout(() => { w.className = "wipe"; done(); }, 420);
    }, 460);
  });
}

// ---------- boot screen ----------
const bootFx = startBootFx($("boot-fx"));
const boot = {
  t0: performance.now(), done: 0, total: 1,
  init() {
    $("boot-logo").innerHTML = [..."CHRISGPT"].map((ch, i) =>
      `<span class="${i >= 5 ? "gpt" : ""}" style="animation-delay:${0.05 + i * 0.04}s">${ch}</span>`).join("");
  },
  progress(msg) {
    if (!$("boot-fill")) return; // boot already gone; background clip loads finishing late
    this.done += 1;
    $("boot-fill").style.width = `${Math.min(100, (this.done / this.total) * 100)}%`;
    if (msg) $("boot-status").textContent = msg;
  },
  async finish() {
    $("boot-fill").style.width = "100%";
    await sleep(Math.max(0, 1100 - (performance.now() - this.t0))); // just long enough for the logo to land
    $("boot-status").textContent = "READY";
    $("boot-status").classList.add("ready");
    $("boot-logo").classList.add("shine");
    await sleep(150);
    bootFx.warp(); // rows of slides slide off sideways into the game
    await sleep(250);
    $("boot").classList.add("out");
    setTimeout(() => { bootFx.stop(); $("boot").remove(); }, 320);
  },
};
boot.init();

// ---------- loading ----------
const STUDY = (new URLSearchParams(location.search).get("study") || "").match(/^L\d\d$/)?.[0] || null;
const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, used for anonymous logs in study mode
const BOARD = "2000-01-01"; // one all-time leaderboard, no daily reset (the scores table keys boards by a date)

// no daily game and no fixed order: every load draws a fresh random game from the round pool,
// one round per tier (EASY -> IMPOSSIBLE), each from a different lecture, steering away from
// rounds this player has seen recently
let gameNo = 0;
const TIERS_IN_ORDER = ["EASY", "MEDIUM", "HARD", "IMPOSSIBLE"];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const played = () => store.get("chrisgpt.games", 0);
const randInt = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
function randomGame(pool) {
  const seen = new Set(store.get("chrisgpt.seen", [])), lecs = new Set(), answers = new Set(), ids = [];
  for (const tier of TIERS_IN_ORDER) {
    const fits = (r) => r.tier === tier && !lecs.has(r.lec) && !answers.has(r.ans);
    let cands = pool.rounds.filter((r) => fits(r) && !seen.has(r.id));
    if (!cands.length) cands = pool.rounds.filter(fits);
    if (!cands.length) cands = pool.rounds.filter((r) => r.tier === tier);
    const r = cands[randInt(cands.length)];
    ids.push(r.id); lecs.add(r.lec); answers.add(r.ans);
  }
  // remember the last ~25 games' rounds so refreshes keep showing new clips
  store.set("chrisgpt.seen", [...store.get("chrisgpt.seen", []), ...ids].slice(-100));
  return ids;
}

async function load() {
  if (STUDY) {
    day = await fetch(`study/${STUDY}.json`).then((r) => { if (!r.ok) throw new Error(); return r.json(); });
  } else {
    const pool = await fetch("games/pool.json").then((r) => r.json());
    day = { stats: pool.stats, rounds: randomGame(pool) };
    gameNo = played() + 1;
  }
  boot.total = 2 + day.rounds.length;
  let ids = day.rounds;
  if (STUDY) {
    // RANDOMIZED EXPERIMENT: practice a random 7 of the lecture's 10 terms; the other 3 are held out
    const key = `chrisgpt.assign.${STUDY}`;
    let practice = JSON.parse(localStorage.getItem(key) || "null");
    if (!practice || !practice.every((id) => ids.includes(id))) {
      const shuffled = ids.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      practice = shuffled.slice(0, Math.min(7, ids.length));
      localStorage.setItem(key, JSON.stringify(practice));
    }
    const held = ids.filter((id) => !practice.includes(id));
    ids = ids.filter((id) => practice.includes(id)); // keep lecture order
    [controls, glossary] = await Promise.all([
      Promise.all(held.map((id) => fetch(`rounds/${id}.json`).then((r) => r.json()))),
      fetch("data/glossary.json").then((r) => r.json()),
    ]);
  }
  rounds = await Promise.all(ids.map((id) => fetch(`rounds/${id}.json`).then((r) => r.json())));
  boot.progress("LOADING ROUNDS…");
  // warm the cache with every clip so rounds start instantly
  const clips = rounds.map((r) => Promise.all([r.clip, r.reveal, r.cam, r.cam_reveal].filter(Boolean)
    .map((u) => fetch(u).then((x) => x.blob()).catch(() => null))).then(() => boot.progress("LOADING CLIPS OF CHRIS…")));
  // only the first round's clips gate the boot screen; the rest keep loading in the background
  await Promise.all([document.fonts.ready, clips[0]]);
  boot.progress("WARMING UP CHRISGPT…");
  if (STUDY) {
    const lec = rounds[0].lecture;
    $("day-label").textContent = `STUDY · LECTURE ${lec.num}`;
    $("start-kicker").textContent = `STUDY MODE · LECTURE ${lec.num}: ${lec.title.toUpperCase()}`;
    document.querySelector("#start-card h1").textContent = "Fill in the key terms.";
    $("start-kicker").classList.remove("hidden");
    $("start-line").innerHTML = `7 terms from <b>${esc(lec.title)}</b>, at the real moments Chris said them.`;
    const sub = document.querySelector("#start-card .start-sub");
    sub.textContent = "First letter shown. ChrisGPT plays too.";
    $("nav-play").classList.remove("on"); $("study-open").classList.add("on");
  } else {
    $("day-label").textContent = `GAME #${gameNo}`;
  }
  setRound(0);
  boot.finish();
}

function renderHud() {
  $("pips").innerHTML = rounds.map((r, i) => {
    const res = results[i];
    const state = res ? (res.tier === "exact" ? "win" : res.points > 0 ? "mid" : "miss") : (i === idx && phase !== "title" ? "on" : "");
    return `<span class="pip t-${r.tier} ${state}" title="${r.tier}">${tierLetter[r.tier]}</span>`;
  }).join("");
  const r = rounds[idx];
  $("pip-label").textContent = phase === "title" ? `${rounds.length} ROUNDS · EASY → IMPOSSIBLE` : `ROUND ${idx + 1} OF ${rounds.length} · ${r.tier}`;
  const k = outguessed();
  $("record").innerHTML = k ? `out-guessed 🤖 <b>${k}×</b>` : "rarer words pay more";
}

const hideTopic = (r) => !STUDY && (r.tier === "HARD" || r.tier === "IMPOSSIBLE");
const lecName = (r) => `Lecture ${r.lecture.num} · ${r.lecture.title}`;

function setRound(i) {
  idx = i;
  const r = rounds[i];
  // on HARD/IMPOSSIBLE the lecture topic would be a big hint, so it stays hidden until the reveal
  $("lec-title").textContent = hideTopic(r) ? "Lecture ?? · topic hidden" : lecName(r);
  video.src = r.clip; video.load();
  reveal.src = r.reveal; reveal.load();
  reveal.classList.add("hidden"); video.classList.remove("hidden");
  $("cam-wrap").classList.toggle("hidden", !r.cam);
  if (r.cam) {
    cam.src = r.cam; cam.load(); camReveal.src = r.cam_reveal; camReveal.load();
    camReveal.classList.add("hidden"); cam.classList.remove("hidden");
  } else { cam.removeAttribute("src"); camReveal.removeAttribute("src"); }
  if (r.lecture.outfit) scene.setOutfit?.(r.lecture.outfit); // dress pixel Chris like the real one that day
  caption.innerHTML = "";
  wordEls = r.words.map((w) => {
    const s = document.createElement("span");
    s.className = "w"; s.textContent = w.w + " ";
    caption.appendChild(s);
    return s;
  });
  blankEl = document.createElement("span");
  blankEl.className = "blank idle";
  blankEl.style.visibility = "hidden";
  caption.appendChild(blankEl);
  input = null;
  renderHud();
}

// ---------- round intro ----------
async function introThenPlay(fromRound) {
  const r = rounds[idx];
  phase = "intro";
  statusEl.innerHTML = "Next up…";
  renderHud();
  const [place, placeName] = PLACES[(idx + (Math.max(gameNo, 1) - 1) * 4) % PLACES.length]; // rotate scenery across games
  const b = $("banner");
  await wipe(() => {
    if (fromRound !== undefined) setRound(idx);
    scene.setLocation?.(place);
    $("banner-round").textContent = `ROUND ${idx + 1} OF ${rounds.length}`;
    const t = $("banner-tier");
    t.textContent = r.tier; t.className = "banner-tier t-" + r.tier.toLowerCase();
    $("banner-place").textContent = placeName;
    $("banner-sub").textContent = `${r.words.length} words of Chris · worth up to ${wordValue(r)} pts`;
    b.classList.remove("hidden"); b.style.animation = "none"; void b.offsetWidth; b.style.animation = "";
    scene.state.mood = "intro";
  });
  statusEl.innerHTML = hideTopic(r) ? "No lecture title this round: just a few words of Chris." : `Lecture ${r.lecture.num}: ${esc(r.lecture.title)}`;
  sfx.blank();
  setTimeout(() => { b.classList.add("hidden"); play(); }, 1700);
}

// ---------- playing the clip ----------
function play() {
  phase = "playing";
  const r = rounds[idx];
  reveal.pause(); reveal.classList.add("hidden"); video.classList.remove("hidden");
  wordEls.forEach((el) => el.classList.remove("on", "now"));
  blankEl.style.visibility = "hidden";
  $("rec").classList.add("on");
  $("submit-btn").disabled = true;
  statusEl.innerHTML = "Listen closely…";
  scene.state.mood = "talk";
  video.currentTime = 0;
  video.play().catch(() => {});
  if (r.cam) {
    camReveal.pause(); camReveal.classList.add("hidden"); cam.classList.remove("hidden");
    cam.currentTime = 0; cam.play().catch(() => {});
  }
  cancelAnimationFrame(raf);
  const tick = () => {
    if (phase !== "playing") return;
    const t = video.currentTime;
    let speaking = false;
    r.words.forEach((w, k) => {
      const el = wordEls[k];
      if (t >= w.s - 0.02) el.classList.add("on");
      const now = t >= w.s && t < w.e + 0.05;
      el.classList.toggle("now", now);
      if (now) speaking = true;
    });
    scene.state.mouthOpen = speaking && Math.floor(t * 9) % 2 === 0;
    if (r.cam && Math.abs(cam.currentTime - t) > 0.15) cam.currentTime = t; // keep the facecam in sync
    $("talk-dot").classList.toggle("on", speaking);
    if (!video.ended) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

video.addEventListener("ended", () => {
  if (phase !== "playing") return;
  $("rec").classList.remove("on");
  $("talk-dot").classList.remove("on");
  scene.state.mouthOpen = false;
  cam.pause();
  wordEls.forEach((el) => { el.classList.add("on"); el.classList.remove("now"); });
  openBlank();
});

function openBlank() {
  const r = rounds[idx];
  phase = "guessing";
  scene.state.mood = "think";
  sfx.blank();
  blankEl.style.visibility = "visible";
  blankEl.className = "blank ready";
  blankEl.innerHTML = "";
  input = document.createElement("input");
  input.setAttribute("aria-label", "Your guess for the next word");
  input.autocomplete = "off"; input.spellcheck = false; input.maxLength = 24;
  if (STUDY) { const a = r.answer.display.toLowerCase(); input.placeholder = a[0] + "_".repeat(a.length - 1); } // study mode: first letter + length
  blankEl.appendChild(input);
  input.focus();
  const sync = () => {
    $("submit-btn").disabled = !normalize(input.value);
    input.style.width = Math.max(7, input.value.length + 1, (input.placeholder || "").length + 1) + "ch";
  };
  sync();
  input.addEventListener("input", () => { sfx.key(); sync(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && normalize(input.value)) submit(); });
  statusEl.innerHTML = `🤖 ChrisGPT has locked in its guess. <b>Your turn: ${GUESS_S} seconds!</b>`;
  guessStart = performance.now();
  startTimer();
}

function startTimer() {
  const el = $("timer"), n = $("timer-n"), fill = $("timer-fill");
  const t0 = performance.now();
  let lastWhole = GUESS_S;
  el.className = "timer panel live";
  const step = (now) => {
    if (phase !== "guessing") return;
    const left = Math.max(0, GUESS_S - (now - t0) / 1000);
    const whole = Math.ceil(left);
    n.textContent = whole;
    fill.style.width = `calc(${(left / GUESS_S) * 100}% - 4px)`;
    el.classList.toggle("warn", left <= 3 && left > 1.5);
    el.classList.toggle("danger", left <= 1.5);
    if (whole !== lastWhole && whole <= 3 && whole > 0) sfx.tick();
    lastWhole = whole;
    if (left <= 0) { submit(true); return; }
    timerRaf = requestAnimationFrame(step);
  };
  timerRaf = requestAnimationFrame(step);
}
function stopTimer() {
  cancelAnimationFrame(timerRaf);
  $("timer").classList.remove("live", "warn", "danger");
  $("timer-n").textContent = GUESS_S;
  $("timer-fill").style.width = "calc(100% - 4px)";
}

// ---------- scoring + reveal ----------
function submit(timedOut = false) {
  if (phase !== "guessing") return;
  phase = "reveal";
  stopTimer();
  const r = rounds[idx];
  const res = scoreGuess(input.value, r);
  res.timedOut = timedOut && !res.guess;
  results[idx] = res;
  logGuess(today(), r, PLAYER, res, performance.now() - guessStart); // anonymous, for the human-vs-model study
  input.disabled = true;
  $("submit-btn").disabled = true;

  blankEl.className = "blank " + (res.tier === "exact" ? "right" : res.points > 0 ? "close" : "wrong");
  if (res.tier !== "exact") {
    const t = document.createElement("span");
    t.className = "truth"; t.textContent = "→ " + r.answer.display;
    blankEl.appendChild(t);
  }
  statusEl.innerHTML = "Here's what Chris actually said…";
  if (res.tier === "exact") { sfx.bullseye(); scene.state.mood = "cheer"; }
  else if (res.tier === "close") { sfx.coin(); scene.state.mood = "cheer"; }
  else if (res.points > 0) { sfx.meh(); scene.state.mood = "idle"; }
  else { sfx.miss(); scene.state.mood = "sad"; }
  if (res.points > 0) scene.bump(res.points);

  countUp($("score"), total, total + res.points);
  total += res.points;
  renderHud();
  playReveal(() => showResult(res, r));
}

function playReveal(then) {
  let done = false;
  const finish = () => { if (!done) { done = true; $("rec").classList.remove("on"); then?.(); } };
  video.pause();
  video.classList.add("hidden");
  reveal.classList.remove("hidden");
  reveal.currentTime = 0;
  if (rounds[idx].cam) {
    cam.pause(); cam.classList.add("hidden"); camReveal.classList.remove("hidden");
    camReveal.currentTime = 0; camReveal.play().catch(() => {});
  }
  $("rec").classList.add("on");
  reveal.play().catch(finish);
  reveal.addEventListener("ended", finish, { once: true });
  setTimeout(finish, 4500);
}

function countUp(el, from, to, dur = 700) {
  const t0 = performance.now();
  el.parentElement.classList.remove("bump"); void el.offsetWidth; el.parentElement.classList.add("bump");
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    el.textContent = fmtInt(from + (to - from) * k);
    if (k < 1) requestAnimationFrame(step); else if (to !== from) sfx.tick();
  };
  requestAnimationFrame(step);
}

function workRows(r) {
  const ex = r.model.explain_answer;
  const ans = esc(r.answer.norm);
  const out = ex.map((row) => {
    if (!row.context.length)
      return `<li><span>any time Chris talks</span><span class="n">says <b>“${ans}”</b> ${fmtInt(row.hits)} of ${fmtInt(row.seen)} words</span></li>`;
    const phrase = `<q>…${esc(row.context.join(" "))}</q>`;
    if (!row.seen) return `<li class="miss"><span>${phrase}</span><span class="n">never heard → shorter phrase</span></li>`;
    return `<li><span>${phrase}</span><span class="n">heard ${row.seen}× · then <b>“${ans}”</b> ${row.hits}×</span></li>`;
  });
  out.push(`<li class="blend"><span>blend all of these (Witten-Bell)</span><span class="n">P(<b>${ans}</b>) = <b>${fmtP(r.model.p_answer)}</b></span></li>`);
  return out.map((li, i) => li.replace("<li", `<li style="animation-delay:${0.3 + i * 0.12}s"`)).join("");
}

// ---------- result card: closeness target, word-value curve, prediction ----------
const SVGNS = 'xmlns="http://www.w3.org/2000/svg"';
const RING = {   // closeness rules as rings of a target: Chris's word is the bullseye
  exact: { name: "EXACT", pts: "100", c: "#4fe07a", what: "the word Chris said" },
  close: { name: "SAME WORD", pts: "80", c: "#9be86f", what: "another form (curve → curves)" },
  meaning: { name: "CLOSE IN MEANING", pts: `${MEANING_MAX}→0`, c: "#ffb547", what: "Chris uses it in the same contexts" },
  number: { name: "CLOSE NUMBER", pts: "60→0", c: "#ffb547", what: "a number near his" },
  plausible: { name: "FITS THE SENTENCE", pts: "25", c: "#7fb2ff", what: "ChrisGPT's top 10, not a filler word" },
  miss: { name: "MISS", pts: "0", c: "#ff5d5d", what: "outside every ring" },
};

function renderEquation(res, r) {
  const j = res.you, t = TIERS[j.tier];
  $("eq-close-v").textContent = `${j.base}%`;
  $("eq-close-s").innerHTML = `${j.word ? `“${esc(j.word)}”` : res.timedOut ? "time ran out" : "no guess"} · <span class="${t.cls}">${t.label}</span>`;
  $("eq-val-v").textContent = res.value;
  $("eq-val-s").innerHTML = `ChrisGPT gave it ${fmtP(r.model.p_answer)}`;
  $("eq-pts-v").textContent = `+${fmtInt(res.points)}`;
  $("eq-pts-s").innerHTML = res.outguessed ? `🏆 out-guessed ChrisGPT` : `of ${res.value} possible`;
  $("eq-pts").classList.toggle("beat", res.outguessed);
}

// the bullseye: distance from the centre = how many closeness points a word gets (centre 100, edge 0)
function renderTarget(res, r) {
  const W = 400, H = 316, cx = 200, cy = 150, R0 = 32, R = 128;
  const rad = (pts) => R0 + (R - R0) * (1 - pts / 100);
  const j = res.you, b = res.bot, ans = r.answer.norm, near = r.meaning?.near || [];
  const P = (rr, deg) => [cx + rr * Math.cos((deg * Math.PI) / 180), cy + rr * Math.sin((deg * Math.PI) / 180)];
  const ring = (pts, cls, label, dash) => `<circle cx="${cx}" cy="${cy}" r="${rad(pts)}" class="rg ${cls}" ${dash ? 'stroke-dasharray="3 4"' : ""}/>`
    + (label ? `<text x="${cx}" y="${cy - rad(pts) - 3}" text-anchor="middle" class="rl ${cls}">${label}</text>` : "");
  let g = `<circle cx="${cx}" cy="${cy}" r="${R}" class="zone-miss"/>`
    + `<circle cx="${cx}" cy="${cy}" r="${rad(0)}" class="zone-mean"/>`
    + ring(25, "fits", "25 FITS", true) + ring(MEANING_MAX, "mean", "") + ring(80, "same", "")
    + `<circle cx="${cx}" cy="${cy}" r="${R0}" class="bull"/>`
    + `<text x="${cx}" y="${cy + 4}" text-anchor="middle" class="ans" style="font-size:${Math.min(14, 96 / Math.max(ans.length, 1)).toFixed(1)}px">${esc(ans.length > 12 ? ans.slice(0, 11) + "…" : ans)}</text>`;
  // nearby words in Chris's lectures, placed by what they would have scored
  const used = new Set([j.word, b.word]);
  const angles = [205, 255, 355, 35, 80, 180];
  near.slice(0, 7).filter(([w]) => !used.has(w)).slice(0, 6).forEach(([w], i) => {
    const pts = meaningPts(near.findIndex((x) => x[0] === w) + 1);
    const [x, y] = P(rad(pts), angles[i]);
    const right = x >= cx;
    g += `<g class="nw"><circle cx="${x}" cy="${y}" r="3.5"/><text x="${x + (right ? 6 : -6)}" y="${y + 4}" text-anchor="${right ? "start" : "end"}">${esc(w)}</text><title>${esc(w)}: #${near.findIndex((q) => q[0] === w) + 1} closest in meaning → ${pts}% close</title></g>`;
  });
  // you and ChrisGPT
  const mark = (who, jj, deg, color, label) => {
    if (!jj.word) return "";
    if (jj.tier === "exact") return `<circle cx="${cx}" cy="${cy}" r="${R0 + (who === "you" ? 5 : 10)}" class="hit" stroke="${color}"/>`;
    const rr = jj.base > 0 ? rad(jj.base) : R + 10;
    const [x, y] = P(rr, deg), right = x >= cx;
    return `<g class="mk ${who}"><circle cx="${x}" cy="${y}" r="7" fill="${color}"/>`
      + `<text x="${x + (right ? 11 : -11)}" y="${y + 4}" text-anchor="${right ? "start" : "end"}" fill="${color}">${label}</text>`
      + `<title>${esc(jj.word)}: ${TIERS[jj.tier].label}, ${jj.base}% close</title></g>`;
  };
  const same = j.word && j.word === b.word;
  if (!same) g += mark("bot", b, 135, "#8fa6ff", `🤖 ${esc(b.word)}`);
  g += mark("you", j, -55, "#ffd34e", `${same ? "you + 🤖" : "you"}: ${esc(j.word || "")}`);
  const hits = [j.tier === "exact" && "you", b.tier === "exact" && "🤖"].filter(Boolean);
  if (hits.length) g += `<text x="${cx}" y="${cy + R + 22}" text-anchor="middle" class="hitlbl">${hits.join(" + ")} hit the bullseye</text>`;
  $("target").innerHTML = `<svg ${SVGNS} viewBox="0 0 ${W} ${H}" role="img" aria-label="Closeness target: your guess ${esc(j.word || "none")} is ${j.base}% close to ${esc(ans)}">${g}</svg>`;

  // the legend doubles as the rule list: which ring your guess landed in
  const keys = j.rules.map((x) => x.key);
  $("rules").innerHTML = [...keys, "miss"].map((k) => {
    const ru = j.rules.find((x) => x.key === k), on = j.tier === k;
    const pts = k === "miss" ? 0 : ru.ok ? ru.pts : 0;
    return `<li class="${on ? "best" : ""} ${ru?.ok || (k === "miss" && on) ? "ok" : ""}" title="${esc(ru?.detail || RING[k].what)}">
      <i style="--c:${RING[k].c}"></i><span class="nm"><b>${RING[k].name}</b></span>
      <span class="pt">${on ? `${pts}%` : RING[k].pts}</span></li>`;
  }).join("");

  let note;
  const g0 = j.word;
  if (!g0) note = res.timedOut ? "Time ran out, so no guess landed on the target." : "No guess this round.";
  else if (j.tier === "exact") note = `<b>Bullseye.</b> You typed exactly what Chris said, so you get the word's full value.`;
  else if (j.tier === "close") note = `<b>“${esc(g0)}”</b> is another form of “${esc(ans)}”, so it lands one ring out: <b>80%</b> of the value.`;
  else if (j.tier === "meaning") note = `<b>Why “${esc(g0)}” is close:</b> in Chris's lectures both words show up near <b>${(j.shared || []).map(esc).join(", ") || "the same words"}</b>. It's the <b>#${j.mrank}</b> closest of ${MEANING_N} words → ${MEANING_MAX} × (1 − ln ${j.mrank} / ln ${MEANING_N + 1}) = <b>${meaningPts(j.mrank)}%</b>.`;
  else if (j.tier === "plausible") note = `<b>“${esc(g0)}”</b> isn't close in meaning, but it fits the sentence: it was ChrisGPT's <b>#${j.rank}</b> pick and ${j.lift.toFixed(1)}× likelier here than usual → <b>25%</b>.`;
  else if (j.tier === "number") note = `<b>${esc(g0)}</b> vs <b>${esc(ans)}</b>: numbers earn points by how close they are on a log scale → <b>${j.base}%</b>.`;
  else note = `<b>“${esc(g0)}”</b> landed outside every ring: ${esc(j.why)}${near.length ? `. The dots are words Chris uses like “${esc(ans)}”, placed by what they'd have earned.` : "."}`;
  if (!near.length && g0) note += ` “${esc(ans)}” is a filler word, so there's no meaning ring to land in.`;
  $("mean-note").innerHTML = note;
}

// value = 10 + 10 × bits: every halving of ChrisGPT's odds adds 10 points
function renderCurve(res, r) {
  const W = 520, H = 200, L = 40, Rr = 14, T = 22, B = 34, BMAX = 11;
  const X = (bits) => L + (Math.min(bits, BMAX) / BMAX) * (W - L - Rr), Y = (v) => T + (1 - v / VALUE_MAX) * (H - T - B);
  const bands = [["EASY", 0, 2.1], ["MEDIUM", 2.1, 4.2], ["HARD", 4.2, 7.2], ["IMPOSSIBLE", 7.2, BMAX]];
  let g = bands.map(([t, a, b]) => `<rect x="${X(a)}" y="${T}" width="${X(b) - X(a)}" height="${H - T - B}" class="band t-${t}"/>`
    + `<text x="${(X(a) + X(b)) / 2}" y="${T - 7}" text-anchor="middle" class="bl t-${t} ${t === r.tier ? "on" : ""}">${t}</text>`).join("");
  for (const v of [0, 40, 80, 120]) g += `<line x1="${L}" x2="${W - Rr}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${v}</text>`;
  for (const [p, lab] of [[1, "100%"], [0.5, "50%"], [0.1, "10%"], [0.01, "1%"], [0.001, "0.1%"]]) {
    const x = X(-Math.log2(p));
    g += `<line x1="${x}" x2="${x}" y1="${H - B}" y2="${H - B + 4}" class="tk"/><text x="${x}" y="${H - B + 16}" text-anchor="middle" class="ax">${lab}</text>`;
  }
  g += `<text x="${(L + W - Rr) / 2}" y="${H - 3}" text-anchor="middle" class="ax t">ChrisGPT's odds for Chris's word, before the reveal →  less expected</text>`;
  const pts = []; for (let b = 0; b <= BMAX; b += 0.25) pts.push(`${X(b).toFixed(1)},${Y(Math.min(VALUE_MAX, VALUE_MIN + VALUE_PER_BIT * b)).toFixed(1)}`);
  g += `<polyline points="${pts.join(" ")}" class="cv"/>`;
  const bx = X(res.bits), by = Y(res.value);
  g += `<line x1="${bx}" x2="${bx}" y1="${by}" y2="${H - B}" class="guide"/><line x1="${L}" x2="${bx}" y1="${by}" y2="${by}" class="guide"/>`;
  if (res.points > 0 && res.points < res.value) g += `<line x1="${bx}" x2="${bx}" y1="${Y(res.points)}" y2="${H - B}" class="earned"/>`
    + `<text x="${bx + 8}" y="${Y(res.points / 2) + 4}" class="el">you got ${res.points}</text>`;
  g += `<circle cx="${bx}" cy="${by}" r="7" class="dot"/>`;
  const lbl = `“${esc(r.answer.norm)}” ${fmtP(r.model.p_answer)} → ${res.value} pts`, right = bx < W * 0.6;
  g += `<text x="${bx + (right ? 12 : -12)}" y="${by - 8}" text-anchor="${right ? "start" : "end"}" class="dl">${lbl}</text>`;
  $("curve").innerHTML = `<svg ${SVGNS} viewBox="0 0 ${W} ${H}" role="img" aria-label="Word value curve: ${lbl}">${g}<title>value = 10 + 10 × bits of surprise (max ${VALUE_MAX})</title></svg>`;
  const bits = res.bits;
  $("curve-title").textContent = `WHY “${r.answer.norm.toUpperCase()}” IS WORTH ${res.value} PTS`;
  $("curve-note").innerHTML = `Every time ChrisGPT's odds <b>halve</b>, the word gets <b>+10 pts</b>. It gave “${esc(r.answer.norm)}” ${fmtP(r.model.p_answer)}, `
    + `${fmtBits(bits)} halvings from certain (<b>${fmtBits(bits)} bits</b> of surprise) → 10 + 10 × ${fmtBits(bits)} = <b>${res.value}</b>.`
    + (bits < 1.5 ? " ChrisGPT saw it coming, so it's cheap." : bits > 7 ? " Almost nobody, human or AI, sees this one coming." : "");
}

function renderPrediction(res, r) {
  const top = r.model.top.slice(0, 5), max = Math.max(top[0].p, r.model.p_answer);
  const shown = top.map((t, i) => ({ ...t, rank: i + 1 }));
  if (!shown.some((t) => t.w === r.answer.norm)) shown.push({ w: r.answer.norm, p: r.model.p_answer, rank: r.model.rank_answer });
  if (res.you.seen && res.you.word && !shown.some((t) => t.w === res.you.word)) shown.push({ w: res.you.word, p: res.you.p, rank: res.you.rank });
  shown.sort((a, b) => a.rank - b.rank);
  $("bars").innerHTML = shown.map((t, i) => {
    const tag = [t.w === r.answer.norm && "Chris", t.w === res.guess && "you", t.rank === 1 && "🤖 pick"].filter(Boolean).join(" · ");
    const gap = i > 0 && t.rank > shown[i - 1].rank + 1;
    return `<li class="${t.w === r.answer.norm ? "ans" : ""} ${t.w === res.guess ? "you" : ""} ${gap ? "gap" : ""}">
      <span class="rk">${t.rank ?? "–"}</span><span class="w">${esc(t.w)}${tag ? ` <small>← ${tag}</small>` : ""}</span>
      <span class="bar"><i data-w="${Math.max(1.5, (t.p / max) * 100)}"></i></span>
      <span class="pc">${fmtP(t.p)}</span></li>`;
  }).join("");
  requestAnimationFrame(() => $("bars").querySelectorAll("i").forEach((i) => (i.style.width = i.dataset.w + "%")));
}

function showResult(res, r) {
  $("lec-title").textContent = lecName(r);
  const v = $("verdict");
  v.textContent = res.points > 0 ? `+${fmtInt(res.points)} POINTS` : "NO POINTS";
  v.className = "verdict " + TIERS[res.tier].cls;
  $("said-word").textContent = `“${r.answer.display}”`;
  const cpt = $("concept");
  cpt.classList.toggle("hidden", !r.concept);
  if (r.concept) cpt.innerHTML = `<span class="k">CS109 CONCEPT</span> ${esc(r.concept.define)}`;
  renderEquation(res, r);
  renderTarget(res, r);
  renderCurve(res, r);
  renderPrediction(res, r);
  $("work").innerHTML = workRows(r);
  $("next-btn").textContent = idx + 1 < rounds.length ? "NEXT ROUND ▶" : "SEE RESULTS ▶";
  $("result-card").classList.remove("hidden");
  $("next-btn").focus();
  statusEl.innerHTML = res.outguessed ? "You out-guessed the model." : res.points > 0 ? `+${fmtInt(res.points)} points.` : "No points this round.";
}

// ---------- study mode: recall quiz (practiced vs held-out terms) ----------
function startRecall() {
  phase = "recall";
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const practiced = shuffle(rounds).filter((r) => glossary[r.answer.norm]).slice(0, controls.length).map((r) => ({ term: r.answer.norm, practiced: true }));
  const held = controls.filter((r) => glossary[r.answer.norm]).map((r) => ({ term: r.answer.norm, practiced: false }));
  const qs = shuffle([...practiced, ...held]);
  const pool = [...rounds, ...controls].map((r) => r.answer.norm);
  const others = Object.keys(glossary);
  recallResults = [];
  scene.state.mood = "think";
  statusEl.innerHTML = "Recall check: match each definition to its term.";
  let k = 0, t0 = 0;
  const ask = () => {
    if (k >= qs.length) { $("recall").classList.add("hidden"); showEnd(); return; }
    const q = qs[k];
    const distract = shuffle(pool.filter((w) => w !== q.term)).slice(0, 2);
    while (distract.length < 3) { const w = others[Math.floor(Math.random() * others.length)]; if (w !== q.term && !distract.includes(w)) distract.push(w); }
    const opts = shuffle([q.term, ...distract]);
    $("recall-kicker").textContent = `RECALL CHECK · ${k + 1} OF ${qs.length}`;
    $("recall-def").textContent = glossary[q.term];
    $("recall-foot").textContent = "Which term matches this definition?";
    $("recall-opts").innerHTML = opts.map((w) => `<button data-w="${esc(w)}">${esc(w)}</button>`).join("");
    t0 = performance.now();
  };
  $("recall-opts").onclick = (e) => {
    const b = e.target.closest("button[data-w]");
    if (!b || b.disabled) return;
    const q = qs[k], ok = b.dataset.w === q.term;
    $("recall-opts").querySelectorAll("button").forEach((x) => {
      x.disabled = true;
      if (x.dataset.w === q.term) x.classList.add("right"); else if (x === b) x.classList.add("wrong");
    });
    ok ? sfx.coin() : sfx.miss();
    recallResults.push({ ...q, correct: ok });
    logQuiz(today(), PLAYER, STUDY, q.term, q.practiced, ok, performance.now() - t0);
    $("recall-foot").innerHTML = ok ? "<b>Correct.</b>" : `The answer is <b>${esc(q.term)}</b>.`;
    k += 1;
    setTimeout(ask, ok ? 900 : 1600);
  };
  $("recall").classList.remove("hidden");
  ask();
}

// ---------- end screen ----------
const emojiFor = (res) => (res.tier === "exact" ? "🟩" : res.tier === "close" ? "🟨" : res.points > 0 ? "🟦" : "🟥");

const YOU_C = "#ffd34e", BOT_C = "#8fa6ff";

// every round: your points (out of the word's value) | the answer | the word's value (how surprising it was)
function renderDuel() {
  const tcls = (j) => (j.tier === "exact" ? "right" : j.points > 0 ? "close" : "wrong");
  $("duel-rows").innerHTML = rounds.map((r, i) => {
    const x = results[i], v = wordValue(r);
    const you = `<div class="dside you ${x.outguessed ? "won" : ""}">
        <span class="g ${tcls(x.you)}">${esc(x.you.word || "—")}<small>${TIERS[x.you.tier].label}${x.you.base ? " · " + x.you.base + "%" : ""}${x.outguessed ? " · 🏆" : ""}</small></span>
        <span class="track"><i style="--w:${(100 * x.points) / v}%"></i></span><b class="pts">${x.points ? "+" + fmtInt(x.points) : "0"}</b></div>`;
    const val = `<div class="dside bot">
        <span class="g">${fmtP(r.model.p_answer)}<small>ChrisGPT's odds</small></span>
        <span class="track"><i style="--w:${(100 * v) / VALUE_MAX}%"></i></span><b class="pts">${v}</b></div>`;
    return `<li style="animation-delay:${i * 0.08}s">${you}
      <div class="mid"><span class="chip ${r.tier}">${tierLetter[r.tier]}</span><b>${esc(r.answer.display)}</b><small>${r.tier}</small></div>
      ${val}</li>`;
  }).join("");
}

// where each of your guesses sits in ChrisGPT's ranked list (log scale): robots pick #1, people don't
function renderRobot() {
  const W = 720, L = 130, R = 20, MAXR = 3000;
  const X = (rank) => L + (Math.log10(Math.min(rank, MAXR)) / Math.log10(MAXR)) * (W - L - R);
  const lanes = [
    ["YOU", YOU_C, results.map((x, i) => (x.you.word ? x.you.rank ?? MAXR : null))],
    ["CHRISGPT", BOT_C, results.map(() => 1)],
    ["REAL CHRIS", "#4fe07a", rounds.map((r) => r.model.rank_answer || MAXR)],
  ];
  const H = 26 + lanes.length * 30;
  const ticks = [1, 10, 100].map((t) => `<line x1="${X(t)}" x2="${X(t)}" y1="14" y2="${H - 14}" class="gl"/><text x="${X(t)}" y="10" text-anchor="middle">#${fmtInt(t)}</text>`).join("")
    + `<text x="${X(MAXR)}" y="10" text-anchor="end">never</text>`;
  const rows = lanes.map(([name, c, ranks], k) => { const y = 30 + k * 30;
    return `<text x="0" y="${y + 4}" fill="${c}" class="lane">${name}</text>` + ranks.map((rk, i) => rk == null ? "" :
      `<circle cx="${X(rk) + (k === 1 ? 0 : (i % 3 - 1) * 2)}" cy="${y + (k === 1 ? 0 : (i % 2 ? 4 : -4))}" r="5" fill="${c}" fill-opacity="${k === 1 ? 0.35 : 0.85}"><title>R${i + 1}: #${rk >= MAXR ? "never" : rk}</title></circle>`).join(""); }).join("");
  const mine = lanes[0][2].filter((v) => v != null);
  const gm = mine.length ? Math.exp(mine.reduce((s, v) => s + Math.log(v), 0) / mine.length) : null;
  const same = results.filter((x) => x.you.word && x.you.rank === 1).length;
  const chris = Math.exp(lanes[2][2].reduce((s, v) => s + Math.log(v), 0) / rounds.length);
  const verdict = gm == null ? "No guesses, no verdict. Try typing something next game!"
    : gm <= 2.5 ? `<b class="bot">Beep boop. 🤖</b> Your guesses were ChrisGPT's own #1 pick ${same} of ${mine.length} times. You think like a phrase-counter.`
    : `<b class="you">Certified human. 🧠</b> Your typical guess was ChrisGPT's <b>#${Math.round(gm)}</b> choice (it agreed with you ${same} of ${mine.length} times). ChrisGPT always says its #1; real Chris's word was typically its <b>#${Math.round(chris)}</b>. People guess from meaning, the model only from which words usually come next.`;
  $("robot").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Rank of each guess in ChrisGPT's list">${ticks}${rows}</svg><p>${verdict}</p>`;
}

function showEnd() {
  phase = "end";
  if (!STUDY) store.set("chrisgpt.games", played() + 1);
  $("result-card").classList.add("hidden");
  const exact = results.filter((x) => x.tier === "exact").length;
  const best = results.reduce((b, x, i) => (x.points > results[b].points ? i : b), 0);
  const max = maxPoints(), k = outguessed();
  $("end-day").textContent = $("day-label").textContent;
  countUp($("end-score"), 0, total, 1100);
  $("end-vs").innerHTML = `out of <b>${fmtInt(max)}</b> possible · ${exact}/${rounds.length} exact`
    + (k ? ` · <b>🏆 out-guessed ChrisGPT ${k}×</b>` : "");
  renderDuel();
  renderRobot();
  const st = day.stats || {};
  $("how-text").innerHTML = `ChrisGPT is a <b>4-gram language model</b> built from scratch on <b>${fmtInt(st.train_words || rounds[0].model.train_words)} words</b> of Chris's lectures. It counts what he says after every 1-, 2- and 3-word phrase and blends those counts with <b>Witten-Bell smoothing</b>, fit by maximum likelihood. Every round is guessed by a copy that <b>never saw that part of the lecture</b>. On unseen lecture it averages <b>${(st.cv_bits_per_word || 6).toFixed(1)} bits of surprise per word</b>. ChatGPT works the same way, just much bigger.`;
  $("endscreen").classList.remove("hidden");
  $("lb-name").value = localStorage.getItem("chrisgpt.name") || "";
  if (STUDY) {
    const lec = rounds[0].lecture;
    document.querySelector(".lb-head .cap").textContent = "STUDY NOTES";
    $("lb-form").classList.add("hidden");
    const pr = recallResults.filter((x) => x.practiced), ho = recallResults.filter((x) => !x.practiced);
    const pc = pr.filter((x) => x.correct).length, hc = ho.filter((x) => x.correct).length;
    $("lb").innerHTML = `<p class="study-note"><b>Recall check:</b> you matched <b>${pc}/${pr.length}</b> terms you practiced and <b>${hc}/${ho.length}</b> terms you didn't.
      Which terms you practiced was chosen at random, so comparing these across everyone who plays measures whether practicing with ChrisGPT actually helps people remember. <span id="exp-stats"></span></p>
      <p class="study-note">Terms from <b>Lecture ${lec.num}: ${esc(lec.title)}</b>: ${[...rounds, ...controls].map((r) => `<b>${esc(r.answer.display)}</b>`).join(", ")}.
      Missed one? See where Chris introduces it on the <a class="inline-link" href="lab#${lec.id}">lecture's surprise map</a>, or pick another lecture.</p>
      <button class="btn" onclick="location.search='?study='">📚 STUDY ANOTHER LECTURE</button>`;
    $("lb-note").textContent = "Study mode scores aren't posted to the leaderboard.";
    $("lb-count").textContent = "";
    scene.state.mood = "cheer";
    quizStats().then((rows) => {
      const g = (p) => rows.find((r) => r.practiced === p) || { n: 0, correct: 0, players: 0 };
      const a = g(true), b = g(false);
      if (a.n && b.n) $("exp-stats").innerHTML = `So far, across ${Math.max(a.players, b.players)} player${Math.max(a.players, b.players) === 1 ? "" : "s"}: practiced terms <b>${Math.round((100 * a.correct) / a.n)}%</b> recalled vs. held-out <b>${Math.round((100 * b.correct) / b.n)}%</b>.`;
    }).catch(() => {});
    return;
  }
  scene.state.mood = total >= max / 4 ? "cheer" : "sad";
  statusEl.innerHTML = "";
  loadBoard();
}

const lbRow = (e, i) => `
    <li class="${e.you ? "you" : ""}"><span class="r">${e.rank ?? i + 1}</span>
      <span class="nm">${esc(e.name)}${e.you ? " (you)" : ""}</span><span class="x">${e.exact}/${rounds.length} exact</span><span class="sc">${fmtInt(e.score)}</span></li>`;

function renderBoard(data, note) {
  const rows = (data?.entries || []).slice().sort((a, b) => b.score - a.score);
  const me = rows.find((e) => e.you), top = rows.slice(0, 12);
  // always show your own row, even when your best is below the top 12
  $("lb").innerHTML = top.map(lbRow).join("") + (me && !top.includes(me) ? `<li class="gap">⋯</li>` + lbRow(me, rows.indexOf(me)) : "");
  $("lb-count").textContent = data ? `${data.total} player${data.total === 1 ? "" : "s"}` : "";
  $("lb-form").classList.toggle("hidden", !!me);
  $("lb-note").innerHTML = note || (me ? "You're on the board. Play another game to beat your best!" : "Play as many games as you like. Your best score counts.");
}

// what happened to THIS game: new high score, or your earlier best still stands
function postedNote(data, name) {
  const me = data?.entries?.find((e) => e.you);
  if (!me) return `Posted as ${esc(name)}.`;
  const rank = me.rank ?? data.entries.indexOf(me) + 1;
  return total >= me.score
    ? `<b>New high score!</b> Posted as ${esc(name)}, #${rank} of ${data.total}.`
    : `This game: ${fmtInt(total)}. Your best (${fmtInt(me.score)}, #${rank}) still stands, and only your best counts.`;
}

async function loadBoard() {
  const saved = localStorage.getItem("chrisgpt.name");
  if (saved && !STUDY) { // returning player: post this game automatically (only your best game of the day counts)
    try { const d = await submitScore(BOARD, PLAYER, saved, total, results.filter((x) => x.tier === "exact").length, outguessed()); renderBoard(d, postedNote(d, saved)); return; }
    catch {}
  }
  try { renderBoard(await getBoard(BOARD, PLAYER)); }
  catch { renderBoard(null, "Leaderboard is offline right now."); }
}

$("lb-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("lb-name").value.trim().slice(0, 16);
  if (!name) { $("lb-name").focus(); return; }
  localStorage.setItem("chrisgpt.name", name);
  $("lb-submit").disabled = true;
  try {
    const exact = results.filter((x) => x.tier === "exact").length;
    const d = await submitScore(BOARD, PLAYER, name, total, exact, outguessed()); renderBoard(d, postedNote(d, name)); sfx.coin();
  } catch { $("lb-note").textContent = "Couldn't post your score. Try again?"; }
  $("lb-submit").disabled = false;
});


$("share-btn").addEventListener("click", async () => {
  const k = outguessed();
  const text = `ChrisGPT ${$("day-label").textContent}\n${results.map(emojiFor).join("")}\n${fmtInt(total)} / ${fmtInt(maxPoints())} pts${k ? ` · out-guessed the AI ${k}×` : ""}\n${location.origin}`;
  try { await navigator.clipboard.writeText(text); toast("Results copied!"); } catch { toast(text); }
});

// ---------- controls ----------
$("mute").textContent = sound.muted ? "🔇" : "🔊";
$("mute").addEventListener("click", () => {
  sound.muted = !sound.muted;
  localStorage.setItem("chrisgpt.muted", sound.muted ? "1" : "0");
  $("mute").textContent = sound.muted ? "🔇" : "🔊";
});
async function openPicker() {
  const idx = await fetch("study/index.json").then((r) => r.json()).catch(() => ({ lectures: [] }));
  $("picker-list").innerHTML = idx.lectures.map((l) => `<li><button data-id="${l.id}">
      <span class="num">LECTURE ${l.num}</span><span>${esc(l.title)}</span>
      <span class="terms">${l.terms.slice(0, 5).map(esc).join(" · ")}</span></button></li>`).join("");
  $("start-card").classList.add("hidden");
  $("picker").classList.remove("hidden");
}
$("study-open").addEventListener("click", () => (phase === "title" ? openPicker() : (location.href = "./?study=")));

// leaderboard from the top nav
$("board-open").addEventListener("click", async () => {
  $("board-modal").classList.remove("hidden");
  $("board-list").innerHTML = "<li>Loading…</li>"; $("board-note").textContent = "";
  try {
    const data = await getBoard(BOARD, PLAYER);
    const all = data.entries || [], top = all.slice(0, 15), me = all.find((e) => e.you);
    const row = (e, i) => `<li class="${e.you ? "you" : ""}"><span class="r">${e.rank ?? i + 1}</span>
      <span class="nm">${esc(e.name)}${e.you ? " (you)" : ""}</span><span class="x">${e.exact}/4 exact</span><span class="sc">${fmtInt(e.score)}</span></li>`;
    $("board-list").innerHTML = (top.map(row).join("") + (me && !top.includes(me) ? `<li class="gap">⋯</li>` + row(me, all.indexOf(me)) : "")) || "<li>No scores yet. Be the first!</li>";
    $("board-note").textContent = `${data.total} player${data.total === 1 ? "" : "s"} · your best game counts`;
  } catch { $("board-list").innerHTML = "<li>Leaderboard is offline right now.</li>"; }
});
const closeBoard = () => $("board-modal").classList.add("hidden");
$("board-close").addEventListener("click", closeBoard);
$("board-modal").addEventListener("click", (e) => { if (e.target.id === "board-modal") closeBoard(); });
$("picker-close").addEventListener("click", () => { if (STUDY) location.search = ""; else { $("picker").classList.add("hidden"); $("start-card").classList.remove("hidden"); } });
$("picker-list").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) location.search = `?study=${b.dataset.id}`; });
if (new URLSearchParams(location.search).has("study") && !STUDY) setTimeout(openPicker, 0);

$("start-btn").addEventListener("click", () => {
  sfx.unlock(); sfx.start();
  $("start-card").classList.add("hidden");
  setTimeout(introThenPlay, 250);
});
$("submit-btn").addEventListener("click", () => submit());
$("hear-btn").addEventListener("click", () => playReveal());
$("next-btn").addEventListener("click", () => {
  if (phase !== "reveal") return;
  $("result-card").classList.add("hidden");
  if (idx + 1 < rounds.length) { idx += 1; introThenPlay(idx); }
  else if (STUDY && controls.length) startRecall();
  else showEnd();
});
$("again-btn").addEventListener("click", () => {
  if (STUDY) { location.search = "?study="; return; }
  location.href = location.pathname; // reload: a fresh random game
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || document.activeElement?.tagName === "INPUT") return;
  if (phase === "title" && !$("start-card").classList.contains("hidden") && !$("boot")) { e.preventDefault(); $("start-btn").click(); }
  else if (phase === "reveal" && !$("result-card").classList.contains("hidden")) { e.preventDefault(); $("next-btn").click(); }
});

load();
