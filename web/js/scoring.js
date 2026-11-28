// ChrisGPT scoring. One score: points = CLOSENESS (0-100%) x WORD VALUE.
//
// WORD VALUE: how surprised ChrisGPT was by the word Chris actually said, before the reveal.
//   bits  = -log2 P_ChrisGPT(chris's word | clip)        (surprisal, L18)
//   value = min(120, 10 + 10 * bits)
//   "turns" at 86% -> 0.2 bits -> 12 pts.  A 1% word -> 6.6 bits -> 76 pts.  1 in 1000 -> 110 pts.
//   Predictable words are cheap, words only a human who knows Chris would get are worth a lot.
//
// CLOSENESS: the best rule that applies to your guess (as a % of the word's value).
//
//   EXACT              100  the word Chris said ("0" = "zero", any capitalization/punctuation)
//   SAME WORD           80  same word, different form ("variable" for "variables")
//   CLOSE IN MEANING  5-70  a word Chris uses in the same contexts as his word ("integral" for "curve").
//                           Similarity = cosine of PPMI vectors built from Chris's lectures
//                           (PMI = log P(w,c) / P(w)P(c): how much more two words co-occur than if
//                           independent, L2). Points fall with the log of its rank among all words:
//                           70 * (1 - ln(rank) / ln(201)): #1 -> 70, #10 -> 39, #50 -> 18, #200 -> 0.
//   CLOSE NUMBER      0-60  a number near Chris's number: 60 * (1 - |log10(guess / answer)|)
//   FITS THE SENTENCE   25  ChrisGPT ranks it top 10 here AND the context makes it >= 2x likelier
//                           than usual (lift = P(word | clip) / P(word); so "the" never counts)
//   MISS                 0  function words ("the", "and", "we") never earn meaning points
//
// ChrisGPT isn't an opponent. Its guess (argmax P(word | clip), made without seeing the answer) is
// judged by the same rules only so we can tell you when you OUT-GUESSED it (got closer than it did).

export const VALUE_MIN = 10, VALUE_PER_BIT = 10, VALUE_MAX = 120;
export const answerP = (round) => round.model.p_answer ?? round.model.p_unseen;
export const wordBits = (round) => -Math.log2(answerP(round));
export const wordValue = (round) => Math.min(VALUE_MAX, Math.round(VALUE_MIN + VALUE_PER_BIT * wordBits(round)));
export const pointsFor = (closeness, round) => Math.round((closeness * wordValue(round)) / 100);
export const TIERS = {
  exact: { pts: 100, label: "EXACT", cls: "g" },
  close: { pts: 80, label: "SAME WORD", cls: "g" },
  meaning: { pts: 70, label: "CLOSE IN MEANING", cls: "y" },
  number: { pts: 60, label: "CLOSE NUMBER", cls: "y" },
  plausible: { pts: 25, label: "FITS THE SENTENCE", cls: "b" },
  miss: { pts: 0, label: "MISS", cls: "r" },
};
export const MEANING_MAX = 70, MEANING_N = 200;
export const meaningPts = (rank) => Math.max(0, Math.round(MEANING_MAX * (1 - Math.log(rank) / Math.log(MEANING_N + 1))));
export const numberPts = (g, a) => Math.max(0, Math.round(60 * (1 - Math.abs(Math.log10(g / a)))));
const LIFT = 2;
const TOP_K = 10;
const TOKEN = /[a-z0-9]+(?:'[a-z]+)?/;

export function normalize(s) {
  const m = (s || "").toLowerCase().replace(/[’`]/g, "'").match(TOKEN);
  return m ? m[0] : "";
}

// "0" and "zero" are the same answer (the transcript uses both)
const NUMS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const canon = (w) => (NUMS.includes(w) ? String(NUMS.indexOf(w)) : w);

// word family: strip common English endings and compare stems
const SUFFIXES = ["ations", "ation", "ities", "ity", "ings", "ing", "ions", "ion", "ally", "ly", "ies", "ied",
  "ed", "es", "er", "est", "ers", "ness", "ment", "ments", "al", "ive", "s", "e", "y"];
function stem(w) {
  for (const suf of SUFFIXES) if (w.length - suf.length >= 4 && w.endsWith(suf)) return w.slice(0, -suf.length);
  return w;
}
export function sameFamily(a, b) {
  if (!a || !b || a === b) return false;
  const sa = stem(a), sb = stem(b);
  if (sa === sb) return true;
  // shared prefix covering most of the shorter word ("calculate" / "calculation")
  let k = 0;
  while (k < a.length && k < b.length && a[k] === b[k]) k++;
  return k >= 5 && k >= 0.75 * Math.min(a.length, b.length);
}

const cache = new WeakMap();
function lookup(round) {
  // round.model.ranked is [[word, P(word | clip), P(word) anywhere], ...] sorted by P(word | clip)
  if (!cache.has(round)) {
    const map = new Map();
    round.model.ranked.forEach(([w, p, pu = 0], k) => map.set(w, { p, pu, rank: k + 1 }));
    cache.set(round, map);
  }
  return cache.get(round);
}

const isNum = (w) => /^\d+(\.\d+)?$/.test(canon(w || ""));

// Every rule is evaluated (so the result card can show all of them); the best one counts.
function judge(word, round) {
  const map = lookup(round);
  const ans = round.answer.norm;
  const hits = word ? [word, canon(word), NUMS[+word]].filter(Boolean).map((v) => map.get(v)).filter(Boolean) : [];
  const hit = hits.sort((a, b) => b.p - a.p)[0];
  const info = { word, p: hit?.p ?? round.model.p_unseen, pu: hit?.pu ?? 0, rank: hit?.rank ?? null, seen: !!hit };
  info.lift = info.pu > 0 ? info.p / info.pu : Infinity;
  const near = round.meaning?.near || [];
  const k = word ? near.findIndex(([w]) => w === word || w === canon(word)) : -1;
  if (k >= 0) Object.assign(info, { mrank: k + 1, cos: near[k][1], shared: near[k][2] });

  const exact = !!word && canon(word) === canon(ans);
  const fam = !!word && !exact && sameFamily(word, ans);
  const rules = [
    { key: "exact", ok: exact, pts: exact ? 100 : 0, detail: exact ? "you said it" : "not the exact word" },
    { key: "close", ok: fam, pts: fam ? 80 : 0, detail: fam ? `a form of “${ans}”` : "not a form of it" },
    { key: "meaning", ok: k >= 0 && !exact && !fam, pts: k >= 0 && !exact && !fam ? meaningPts(k + 1) : 0,
      detail: !word ? "—" : exact || fam ? "covered above" : k >= 0 ? `#${k + 1} of ${MEANING_N} closest words` : `not in the ${MEANING_N} closest words` },
  ];
  if (isNum(ans)) {
    const ok = !!word && isNum(word) && !exact && +canon(ans) > 0 && +canon(word) > 0;
    const pts = ok ? numberPts(+canon(word), +canon(ans)) : 0;
    rules.push({ key: "number", ok: pts > 0, pts, detail: ok ? `${word} vs ${ans}: off by ×${(Math.max(+canon(word), +canon(ans)) / Math.min(+canon(word), +canon(ans))).toFixed(1)}` : "not a number" });
  }
  const fits = !!hit && hit.rank <= TOP_K && info.lift >= LIFT && !exact;
  rules.push({ key: "plausible", ok: fits, pts: fits ? 25 : 0,
    detail: !hit ? "Chris never said it" : hit.rank > TOP_K ? `ChrisGPT's #${hit.rank} pick (needs top ${TOP_K})` : info.lift < LIFT ? "too generic: fits any sentence" : exact ? "covered above" : `ChrisGPT's #${hit.rank} pick, ${info.lift.toFixed(1)}× likelier here` });

  const best = rules.filter((r) => r.ok).sort((a, b) => b.pts - a.pts)[0];
  const tier = best ? best.key : "miss";
  const why = !word ? "no guess" : best ? best.detail : k < 0 ? `not close to “${ans}”` : "no rule matched";
  return { ...info, rules, tier, base: best ? best.pts : 0, why };
}

export function scoreGuess(raw, round) {
  const value = wordValue(round), bits = wordBits(round);
  const you = judge(normalize(raw), round);
  const bot = judge(round.model.top[0].w, round);
  you.points = pointsFor(you.base, round);
  bot.points = pointsFor(bot.base, round);
  const outguessed = you.base > 0 && you.base > bot.base; // you got closer to Chris's word than ChrisGPT did
  return { guess: you.word, tier: you.tier, points: you.points, closeness: you.base, value, bits, you, bot, outguessed };
}
