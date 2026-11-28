// ChrisGPT scoring: four clear tiers, the same rules for you and for ChrisGPT.
//
//   EXACT      100  the word Chris said ("0" = "zero", any capitalization/punctuation)
//   SO CLOSE    60  same word family ("variable" for "variables", "calculate" for "calculation")
//   PLAUSIBLE   25  a word that genuinely fits here: ChrisGPT ranks it in its top 10 for this
//                   blank AND the context makes it at least 2x likelier than usual
//                   (lift = P(word | clip) / P(word) >= 2, so "the" doesn't count; CS109 L2)
//   MISS         0
//   x difficulty: EASY x1, MEDIUM x2, HARD x3, IMPOSSIBLE x5
//
// ChrisGPT's guess is simply its most likely word (argmax P(word | clip)).

export const MULT = { EASY: 1, MEDIUM: 2, HARD: 3, IMPOSSIBLE: 5 };
export const TIERS = {
  exact: { pts: 100, label: "EXACT", cls: "g" },
  close: { pts: 60, label: "SO CLOSE", cls: "y" },
  plausible: { pts: 25, label: "PLAUSIBLE", cls: "b" },
  miss: { pts: 0, label: "MISS", cls: "r" },
};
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

function judge(word, round) {
  const map = lookup(round);
  const ans = round.answer.norm;
  const hits = [word, canon(word), NUMS[+word]].filter(Boolean).map((v) => map.get(v)).filter(Boolean);
  const hit = hits.sort((a, b) => b.p - a.p)[0];
  const info = { word, p: hit?.p ?? round.model.p_unseen, pu: hit?.pu ?? 0, rank: hit?.rank ?? null, seen: !!hit };
  info.lift = info.pu > 0 ? info.p / info.pu : Infinity;
  if (!word) return { ...info, tier: "miss", why: "no guess" };
  if (canon(word) === canon(ans)) return { ...info, tier: "exact", why: "the exact word" };
  if (sameFamily(word, ans)) return { ...info, tier: "close", why: `same word family as “${ans}”` };
  if (hit && hit.rank <= TOP_K && info.lift >= LIFT)
    return { ...info, tier: "plausible", why: `ChrisGPT's #${hit.rank} pick for this blank` };
  if (hit && hit.rank <= TOP_K) return { ...info, tier: "miss", why: "fits anywhere, not this sentence" };
  return { ...info, tier: "miss", why: hit ? `ChrisGPT ranked it #${hit.rank}` : "Chris never said it" };
}

export function scoreGuess(raw, round) {
  const mult = MULT[round.tier] ?? 1;
  const you = judge(normalize(raw), round);
  const bot = judge(round.model.top[0].w, round);
  you.points = TIERS[you.tier].pts * mult;
  bot.points = TIERS[bot.tier].pts * mult;
  const winner = you.points > bot.points ? "you" : bot.points > you.points ? "bot" : "tie";
  return { guess: you.word, tier: you.tier, points: you.points, mult, you, bot, winner };
}
