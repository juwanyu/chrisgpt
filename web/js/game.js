import { startBootFx } from "./bootfx.js";
import { makeScene } from "./scene.js";
import { sfx, sound } from "./sfx.js";
import { scoreGuess, normalize, MULT, TIERS, meaningPts, MEANING_MAX, MEANING_N } from "./scoring.js";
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
const CONTEXT_S = { EASY: 8, MEDIUM: 6, HARD: 3, IMPOSSIBLE: 2 };
const GUESS_S = 10; // seconds to type your guess once the clip stops
const tierLetter = { EASY: "E", MEDIUM: "M", HARD: "H", IMPOSSIBLE: "!" };

const uuid = () => crypto.randomUUID?.() ||
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
const PLAYER = (/^[0-9a-f-]{36}$/.test(localStorage.getItem("chrisgpt.player") || "") && localStorage.getItem("chrisgpt.player")) || (() => {
  const id = uuid();
  localStorage.setItem("chrisgpt.player", id);
  return id;
})();

let day, rounds = [], idx = 0, total = 0, botTotal = 0, results = [];
let controls = [], glossary = {}, recallResults = [];
let phase = "title", wordEls = [], blankEl, input, raf, timerRaf, guessStart = 0;

// ---------- small helpers ----------
const fmtInt = (n) => Math.round(n).toLocaleString();
const fmtP = (p) => (p >= 0.995 ? ">99%" : p >= 0.01 ? Math.round(p * 100) + "%" : p >= 0.001 ? (p * 100).toFixed(1) + "%" : "1 in " + fmtInt(1 / p));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const wins = () => ({
  you: results.filter((x) => x.winner === "you").length,
  bot: results.filter((x) => x.winner === "bot").length,
  tie: results.filter((x) => x.winner === "tie").length,
});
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

// unlimited play: a library of games; each player gets them in their own shuffled order, unplayed first
let GAMES = [], gameNo = 0;
const played = () => JSON.parse(localStorage.getItem("chrisgpt.played") || "[]");
function playerOrder(list) {
  let h = 0; for (const ch of PLAYER) h = (h * 31 + ch.charCodeAt(0)) >>> 0; // seed from the player id
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { h = (h * 1103515245 + 12345) >>> 0; const j = h % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function nextGame() {
  const order = playerOrder(GAMES), seen = new Set(played());
  return order.find((g) => !seen.has(g)) || order[Math.floor(Math.random() * order.length)];
}

async function load() {
  const want = new URLSearchParams(location.search).get("game");
  if (!STUDY) {
    GAMES = (await fetch("games/index.json").then((r) => r.json())).games;
  }
  const gid = want && GAMES.includes(want) ? want : nextGame();
  day = STUDY ? await fetch(`study/${STUDY}.json`).then((r) => { if (!r.ok) throw new Error(); return r.json(); })
              : await fetch(`games/${gid}.json`).then((r) => r.json());
  gameNo = GAMES.indexOf(gid) + 1;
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
    document.querySelector("#start-card p").innerHTML = `7 CS109 terms from <b>${esc(lec.title)}</b>, at the real moments Chris said them. First letter shown. ChrisGPT plays too.`;
    $("nav-play").classList.remove("on"); $("study-open").classList.add("on");
  } else {
    const n = played().length;
    $("day-label").textContent = `GAME #${gameNo} OF ${GAMES.length}`;
    $("start-kicker").textContent = n ? `STANFORD CS109 · GAME #${gameNo} · YOU'VE PLAYED ${n}` : `STANFORD CS109 · GAME #${gameNo}`;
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
  $("record").innerHTML = `ChrisGPT 🤖 <b>${fmtInt(botTotal)}</b>`;
}

function setRound(i) {
  idx = i;
  const r = rounds[i];
  $("lec-title").textContent = `Lecture ${r.lecture.num} · ${r.lecture.title}`;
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
    $("banner-sub").textContent = `~${CONTEXT_S[r.tier]} seconds of Chris · points ×${MULT[r.tier]}`;
    b.classList.remove("hidden"); b.style.animation = "none"; void b.offsetWidth; b.style.animation = "";
    scene.state.mood = "intro";
  });
  statusEl.innerHTML = `Lecture ${r.lecture.num}: ${esc(r.lecture.title)}`;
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
  botTotal += res.bot.points;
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

function fillSide(who, j, res) {
  const t = TIERS[j.tier];
  $(`${who}-word`).textContent = j.word ? `“${j.word}”` : (res.timedOut && who === "you" ? "time ran out" : "—");
  const tier = $(`${who}-tier`);
  tier.textContent = t.label; tier.className = "tier " + t.cls;
  $(`${who}-why`).textContent = j.tier === "exact" ? "" : j.why;
  $(`${who}-pts`).textContent = `+${j.points}`;
  $(`side-${who}`).classList.toggle("win", res.winner === who);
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

const RULE_INFO = {
  exact: ["EXACT", "100", "the word Chris said"],
  close: ["SAME WORD", "80", "another form of it (curve → curves)"],
  meaning: ["CLOSE IN MEANING", `up to ${MEANING_MAX}`, "Chris uses it in the same contexts"],
  number: ["CLOSE NUMBER", "up to 60", "a number near his"],
  plausible: ["FITS THE SENTENCE", "25", "ChrisGPT's top 10, and not a filler word"],
};

// every scoring rule, checked against your guess; the best one that applies is highlighted
function renderRules(res, r) {
  const j = res.you;
  $("rules").innerHTML = j.rules.map((x) => {
    const [name, max, what] = RULE_INFO[x.key];
    const best = x.ok && x.key === j.tier;
    return `<li class="${x.ok ? "ok" : "no"} ${best ? "best" : ""}">
      <span class="mk">${x.ok ? "✓" : "✗"}</span>
      <span class="nm"><b>${name}</b><small>${what}</small></span>
      <span class="dt">${esc(x.detail)}</span>
      <span class="pt">${x.ok ? x.pts : "0"}<small>/${max.replace("up to ", "")}</small></span></li>`;
  }).join("");
  const b = res.bot;
  $("formula").innerHTML = `<span>You: <em>${j.base}</em> × ${r.tier} <em>×${res.mult}</em> = <em class="big">+${fmtInt(res.points)}</em></span>
    <span class="bot">ChrisGPT: ${b.base} × ${res.mult} = <b>+${fmtInt(b.points)}</b></span>`;
}

// meaning map: the words Chris uses most like his word, with what each would have scored
function renderMeaning(res, r) {
  const ans = r.answer.norm, near = r.meaning?.near || [];
  const j = res.you, g = j.word;
  $("mean-title").innerHTML = `WORDS CHRIS USES LIKE “${esc(ans)}” · WHAT EACH WOULD SCORE`;
  if (!near.length) { $("mean-bars").innerHTML = ""; $("mean-note").textContent = `“${ans}” is a filler word, so only the exact word counts.`; return; }
  const rows = near.slice(0, 6).map(([w, c], i) => ({ w, c, rank: i + 1 }));
  if (j.mrank > 6) rows.push({ w: near[j.mrank - 1][0], c: j.cos, rank: j.mrank });
  const max = near[0][1];
  $("mean-bars").innerHTML = rows.map((t) => `
    <li class="${t.w === g || t.w === res.bot.word ? "you" : ""} ${t.rank > 6 ? "gap" : ""}">
      <span class="rk">${t.rank}</span><span class="w">${esc(t.w)}${t.w === g ? " ← you" : t.w === res.bot.word ? " ← 🤖" : ""}</span>
      <span class="bar"><i data-w="${Math.max(2, (t.c / max) * 100)}"></i></span>
      <span class="pc">${meaningPts(t.rank)} pts</span>
    </li>`).join("");
  requestAnimationFrame(() => $("mean-bars").querySelectorAll("i").forEach((i) => (i.style.width = i.dataset.w + "%")));
  let note;
  if (!g) note = "";
  else if (j.tier === "exact" || j.tier === "close") note = `You got the word itself, so meaning doesn't matter here.`;
  else if (j.mrank) note = `<b>Why “${esc(g)}” is close:</b> in Chris's lectures, both words show up near <b>${(j.shared || []).map(esc).join(", ") || "the same words"}</b>.
    It's the <b>#${j.mrank}</b> closest of ${fmtInt(near.length)} words → ${MEANING_MAX} × (1 − ln ${j.mrank} / ln ${MEANING_N + 1}) = <b>${meaningPts(j.mrank)}</b>.`;
  else note = `<b>“${esc(g)}”</b> isn't among the ${MEANING_N} words Chris uses most like “${esc(ans)}”${j.seen ? "" : " (he never said it)"}, so it gets no meaning points.`;
  $("mean-note").innerHTML = note + ` <span class="dim">Bar = how often the two words share the same neighbours (cosine of PMI counts, L2).</span>`;
}

function showResult(res, r) {
  const v = $("verdict");
  v.textContent = res.winner === "you" ? "YOU WIN THE ROUND!" : res.winner === "bot" ? "CHRISGPT WINS" : "TIE ROUND";
  v.className = "verdict " + res.winner;
  $("said-word").textContent = `“${r.answer.display}”`;
  fillSide("you", res.you, res);
  fillSide("bot", res.bot, res);
  renderRules(res, r);
  renderMeaning(res, r);
  $("lock-note").innerHTML = `🔒 <b>ChrisGPT didn't know the answer either.</b> It locked in its guess before the reveal, using only the words in this clip and ${fmtInt(r.model.train_words)} words of Chris's <i>other</i> lectures. Its guess is scored by the exact same rules as yours.`;

  const top = r.model.top, max = top[0].p;
  const shown = top.slice();
  if (res.you.seen && res.you.rank > 5) shown.push({ w: res.you.word, p: res.you.p, rank: res.you.rank });
  $("bars").innerHTML = shown.map((t, i) => `
    <li class="${t.w === r.answer.norm ? "ans" : ""} ${t.w === res.guess ? "you" : ""}">
      <span class="rk">${t.rank ?? i + 1}</span><span class="w">${esc(t.w)}</span>
      <span class="bar"><i data-w="${Math.max(1.5, (t.p / max) * 100)}"></i></span>
      <span class="pc">${fmtP(t.p)}</span>
    </li>`).join("");
  requestAnimationFrame(() => $("bars").querySelectorAll("i").forEach((i) => (i.style.width = i.dataset.w + "%")));
  $("work").innerHTML = workRows(r);
  $("next-btn").textContent = idx + 1 < rounds.length ? "NEXT ROUND ▶" : "SEE RESULTS ▶";
  $("result-card").classList.remove("hidden");
  $("next-btn").focus();
  statusEl.innerHTML = res.winner === "you" ? "You out-guessed the model." : res.winner === "bot" ? "ChrisGPT takes this one." : "Dead even.";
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

// cumulative points after each round, you vs ChrisGPT (inline SVG step chart)
function renderRace() {
  const W = 720, H = 190, L = 44, R = 175, T = 12, B = 30;
  let a = 0, b = 0;
  const ys = [[0, 0], ...results.map((x) => [(a += x.points), (b += x.bot.points)])];
  const top = Math.max(100, a, b), n = results.length;
  const X = (i) => L + (i / n) * (W - L - R), Y = (v) => T + (1 - v / top) * (H - T - B);
  const path = (k) => ys.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p[k]).toFixed(1)}`).join("");
  const grid = [0, 0.5, 1].map((f) => { const v = Math.round(top * f); return `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${fmtInt(v)}</text>`; }).join("");
  const xs = rounds.map((r, i) => `<text x="${X(i + 1)}" y="${H - 10}" text-anchor="middle" class="t-${r.tier}">${tierLetter[r.tier]}${i + 1}</text>`).join("");
  const dots = (k, c) => ys.slice(1).map((p, i) => `<circle cx="${X(i + 1)}" cy="${Y(p[k])}" r="3.5" fill="${c}"/>`).join("");
  const lab = (k, c, txt) => `<text x="${X(n) + 8}" y="${Y(ys[n][k]) + 4 + (k ? (Math.abs(Y(a) - Y(b)) < 16 ? (b > a ? -8 : 8) : 0) : (Math.abs(Y(a) - Y(b)) < 16 ? (a >= b ? -8 : 8) : 0))}" fill="${c}" class="end">${txt} ${fmtInt(ys[n][k])}</text>`;
  $("race").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative points: you ${a}, ChrisGPT ${b}">
    ${grid}${xs}
    <path d="${path(1)}" stroke="${BOT_C}" class="ln"/><path d="${path(0)}" stroke="${YOU_C}" class="ln"/>
    ${dots(1, BOT_C)}${dots(0, YOU_C)}${lab(0, YOU_C, "YOU")}${lab(1, BOT_C, "CHRISGPT")}</svg>`;
}

// butterfly chart: your points grow left, ChrisGPT's grow right, the answer in the middle
function renderDuel() {
  const tcls = (j) => (j.tier === "exact" ? "right" : j.points > 0 ? "close" : "wrong");
  $("duel-rows").innerHTML = rounds.map((r, i) => {
    const x = results[i], full = 100 * MULT[r.tier];
    const side = (who, j) => `<div class="dside ${who} ${x.winner === who ? "won" : ""}">
        <span class="g ${tcls(j)}">${esc(j.word || "—")}<small>${TIERS[j.tier].label}${j.points ? " · " + j.base + "×" + MULT[r.tier] : ""}</small></span>
        <span class="track"><i style="--w:${(100 * j.points) / full}%"></i></span><b class="pts">${j.points ? "+" + fmtInt(j.points) : "0"}</b></div>`;
    return `<li style="animation-delay:${i * 0.08}s">${side("you", x.you)}
      <div class="mid"><span class="chip ${r.tier}">${tierLetter[r.tier]}</span><b>${esc(r.answer.display)}</b><small>${r.tier} · up to ${full}</small></div>
      ${side("bot", x.bot)}</li>`;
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
  if (!STUDY && day.game) localStorage.setItem("chrisgpt.played", JSON.stringify([...new Set([...played(), day.game])]));
  $("result-card").classList.add("hidden");
  const exact = results.filter((x) => x.tier === "exact").length;
  const best = results.reduce((b, x, i) => (x.points > results[b].points ? i : b), 0);
  const w = wins();
  const max = rounds.reduce((s, r) => s + 100 * MULT[r.tier], 0);
  $("end-day").textContent = $("day-label").textContent;
  countUp($("end-score"), 0, total, 1100);
  const rec = `won ${w.you}, lost ${w.bot}, tied ${w.tie} rounds`;
  $("end-vs").innerHTML = total > botTotal
    ? `You beat ChrisGPT 🤖 <b>${fmtInt(total)}–${fmtInt(botTotal)}</b> <span class="sub">(${rec})</span>`
    : total < botTotal ? `ChrisGPT 🤖 beat you <b class="lose">${fmtInt(botTotal)}–${fmtInt(total)}</b> <span class="sub">(${rec})</span>`
    : `Dead heat with ChrisGPT 🤖 at <b>${fmtInt(total)}</b> <span class="sub">(${rec})</span>`;
  renderRace();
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
  scene.state.mood = total >= botTotal ? "cheer" : "sad";
  statusEl.innerHTML = "";
  loadBoard();
}

function renderBoard(data, note) {
  const rows = (data?.entries || []).map((e) => ({ ...e, bot: false }));
  rows.push({ name: "ChrisGPT 🤖", score: botTotal, exact: results.filter((x) => x.bot.tier === "exact").length, bot: true });
  rows.sort((a, b) => b.score - a.score);
  $("lb").innerHTML = rows.slice(0, 12).map((e, i) => `
    <li class="${e.you ? "you" : ""} ${e.bot ? "bot" : ""}"><span class="r">${i + 1}</span>
      <span class="nm">${esc(e.name)}${e.you ? " (you)" : ""}</span><span class="x">${e.exact}/${rounds.length} exact</span><span class="sc">${fmtInt(e.score)}</span></li>`).join("");
  $("lb-count").textContent = data ? `${data.total} player${data.total === 1 ? "" : "s"} today` : "";
  const mine = data?.entries?.some((e) => e.you);
  $("lb-form").classList.toggle("hidden", !!mine || !!localStorage.getItem("chrisgpt.name"));
  $("lb-note").textContent = note || (mine ? "You're on the board. Play another game to beat your best!" : "Play as many games as you like. Your best score today counts.");
}

async function loadBoard() {
  const saved = localStorage.getItem("chrisgpt.name");
  if (saved && !STUDY) { // returning player: post this game automatically (only your best game of the day counts)
    try { renderBoard(await submitScore(today(), PLAYER, saved, total, results.filter((x) => x.tier === "exact").length, wins().you), `Posted as ${saved}. Only your best game today counts.`); return; }
    catch {}
  }
  try { renderBoard(await getBoard(today(), PLAYER)); }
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
    renderBoard(await submitScore(today(), PLAYER, name, total, exact, wins().you), `Posted as ${name}. Play more games: only your best today counts.`); sfx.coin();
  } catch { $("lb-note").textContent = "Couldn't post your score. Try again?"; }
  $("lb-submit").disabled = false;
});


$("share-btn").addEventListener("click", async () => {
  const w = wins();
  const text = `ChrisGPT ${$("day-label").textContent}\n${results.map(emojiFor).join("")}\n${fmtInt(total)} pts vs ChrisGPT 🤖 ${fmtInt(botTotal)}\n${location.origin}`;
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
    const data = await getBoard(today(), PLAYER);
    $("board-list").innerHTML = (data.entries || []).slice(0, 15).map((e, i) => `<li class="${e.you ? "you" : ""}"><span class="r">${i + 1}</span>
      <span class="nm">${esc(e.name)}${e.you ? " (you)" : ""}</span><span class="x">${e.exact}/4 exact</span><span class="sc">${fmtInt(e.score)}</span></li>`).join("") || "<li>No scores yet today. Be the first!</li>";
    $("board-note").textContent = `${data.total} player${data.total === 1 ? "" : "s"} today · your best game of the day counts`;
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
  location.search = `?game=${nextGame()}`; // a fresh game you haven't played yet
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || document.activeElement?.tagName === "INPUT") return;
  if (phase === "title" && !$("start-card").classList.contains("hidden") && !$("boot")) { e.preventDefault(); $("start-btn").click(); }
  else if (phase === "reveal" && !$("result-card").classList.contains("hidden")) { e.preventDefault(); $("next-btn").click(); }
});

load();
