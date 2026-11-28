import { makeScene } from "./scene.js";
import { sfx, sound } from "./sfx.js";
import { scoreGuess, normalize, MULT, TIERS } from "./scoring.js";
import { getBoard, submitScore, logGuess, logSurvey, surveyStats, logQuiz, quizStats } from "./api.js";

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
const GUESS_S = 7; // seconds to type your guess once the clip stops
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
const boot = {
  t0: performance.now(), done: 0, total: 1,
  init() {
    $("boot-logo").innerHTML = [..."CHRISGPT"].map((ch, i) =>
      `<span class="${i >= 5 ? "gpt" : ""}" style="animation-delay:${0.25 + i * 0.09}s">${ch}</span>`).join("");
  },
  progress(msg) {
    this.done += 1;
    $("boot-fill").style.width = `${Math.min(100, (this.done / this.total) * 100)}%`;
    if (msg) $("boot-status").textContent = msg;
  },
  async finish() {
    $("boot-fill").style.width = "100%";
    await sleep(Math.max(0, 2300 - (performance.now() - this.t0))); // let the logo land
    $("boot-status").textContent = "READY";
    $("boot-status").classList.add("ready");
    $("boot-logo").classList.add("shine");
    await sleep(650);
    $("boot").classList.add("out");
    setTimeout(() => $("boot").remove(), 600);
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
  await Promise.all([document.fonts.ready, ...clips]);
  boot.progress("WARMING UP CHRISGPT…");
  if (STUDY) {
    const lec = rounds[0].lecture;
    $("day-label").textContent = `STUDY · LECTURE ${lec.num}`;
    $("start-kicker").textContent = `STUDY MODE · LECTURE ${lec.num}: ${lec.title.toUpperCase()}`;
    document.querySelector("#start-card h1").textContent = "Fill in the key terms.";
    document.querySelector("#start-card p").innerHTML = `7 CS109 terms from <b>${esc(lec.title)}</b>, at the real moments Chris said them. Hints on every blank. ChrisGPT plays too.`;
    $("quiz-pre").classList.add("hidden");
    $("study-open").textContent = "📚 Pick a different lecture";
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
  const [place, placeName] = PLACES[idx % PLACES.length];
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

// Easy shows the first letter and length, Medium the length only, Hard/Impossible nothing.
function hintFor(r) {
  const a = r.answer.display.toLowerCase();
  if (r.tier === "EASY") return `starts with “${a[0].toUpperCase()}” · ${a.length} letters`;
  if (r.tier === "MEDIUM") return `${a.length} letters`;
  return "";
}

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
  const a = r.answer.display.toLowerCase();
  if (r.tier === "EASY") input.placeholder = a[0] + "_".repeat(a.length - 1);
  else if (r.tier === "MEDIUM") input.placeholder = "_".repeat(a.length);
  blankEl.appendChild(input);
  const hint = hintFor(r);
  if (hint) {
    const h = document.createElement("span");
    h.className = "hint"; h.textContent = "HINT: " + hint;
    caption.appendChild(h);
  }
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

function showResult(res, r) {
  const v = $("verdict");
  v.textContent = res.winner === "you" ? "YOU WIN THE ROUND!" : res.winner === "bot" ? "CHRISGPT WINS" : "TIE ROUND";
  v.className = "verdict " + res.winner;
  $("said-word").textContent = `“${r.answer.display}”`;
  fillSide("you", res.you, res);
  fillSide("bot", res.bot, res);
  $("formula").innerHTML = `Your points: <em>${TIERS[res.tier].label} ${TIERS[res.tier].pts}</em> × ${r.tier} <em>×${res.mult}</em> = <em>+${res.points}</em>`;
  $("lock-note").textContent = `🔒 ChrisGPT never saw this clip. It guessed from ${fmtInt(r.model.train_words)} words of Chris's other lectures, just counting what he says after each phrase.`;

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
  $("stats").innerHTML = [
    ["Your score", fmtInt(total), `of ${fmtInt(max)} possible`],
    ["ChrisGPT 🤖", fmtInt(botTotal), total > botTotal ? "you beat it" : total < botTotal ? "it beat you" : "tied"],
    ["Exact words", `${exact}/${results.length}`, "bullseyes"],
    ["Best round", `R${best + 1}`, `+${fmtInt(results[best].points)}`],
  ].map(([k, v, s]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("");
  $("round-strip").innerHTML = rounds.map((r, i) => {
    const x = results[i];
    const tail = r.words.slice(-4).map((w) => w.w).join(" ");
    const cls = (j) => (j.tier === "exact" ? "right" : j.points > 0 ? "close" : "wrong");
    return `<li><span class="chip ${r.tier}">${tierLetter[r.tier]}</span>
      <span class="ctx">&lrm;…${esc(tail)} <b>${esc(r.answer.display)}</b>&lrm;</span>
      <span class="g1 ${cls(x.you)}">${esc(x.guess || "—")}</span>
      <span class="g2 ${x.bot.tier === "exact" ? "right" : ""}">🤖 ${esc(x.bot.word)}</span>
      <span class="wl ${x.winner}">${x.winner === "you" ? "W" : x.winner === "bot" ? "L" : "T"}</span></li>`;
  }).join("");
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
    $("quiz-post").classList.add("hidden");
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

// one-question AI-literacy check, before and after (anonymous)
const QUIZ_LABEL = { understands: "it understands like a person", predicts: "it predicts the next word", searches: "it looks things up", unsure: "not sure" };
document.querySelectorAll(".quiz").forEach((q) => q.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a]");
  if (!b || q.classList.contains("done")) return;
  q.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  q.classList.add("done");
  logSurvey(today(), PLAYER, q.dataset.phase, b.dataset.a);
  if (q.dataset.phase === "post") {
    try {
      const rows = await surveyStats();
      const share = (ph) => { const all = rows.filter((r) => r.phase === ph); const n = all.reduce((s, r) => s + +r.n, 0);
        const k = all.filter((r) => r.answer === "predicts").reduce((s, r) => s + +r.n, 0); return n ? [Math.round((100 * k) / n), n] : [0, 0]; };
      const [pre, npre] = share("pre"), [post, npost] = share("post");
      $("quiz-stats").innerHTML = `Across all players: <b>${pre}%</b> said “${QUIZ_LABEL.predicts}” before playing (n=${npre}), <b>${post}%</b> after (n=${npost}). It's the right answer: ChatGPT is a much bigger ChrisGPT.`;
    } catch {}
  }
}));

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
$("study-open").addEventListener("click", openPicker);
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
