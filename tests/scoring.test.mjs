import { readFileSync } from "node:fs";
import { scoreGuess, sameFamily, wordValue, VALUE_MAX } from "../web/js/scoring.js";
const root = new URL("../web/", import.meta.url);
const games = JSON.parse(readFileSync(new URL("games/index.json", root))).games;
const day = { rounds: games.flatMap((g) => JSON.parse(readFileSync(new URL(`games/${g}.json`, root))).rounds) };
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } };
const FILLER = ["the", "and", "of", "a", "is", "to", "that"];
const fill = Object.fromEntries(FILLER.map((g) => [g, 0]));
for (const id of day.rounds) {
  const r = JSON.parse(readFileSync(new URL(`rounds/${id}.json`, root)));
  const v = wordValue(r);
  check(v >= 10 && v <= VALUE_MAX, `${id} word value ${v} in range`);
  for (const g of [r.answer.display, r.answer.display.toUpperCase() + "!", " " + r.answer.norm + ". "])
    check(scoreGuess(g, r).tier === "exact" && scoreGuess(g, r).points === v, `${id} exact '${g}'`);
  check(scoreGuess("asdfgh", r).points === 0, `${id} gibberish`);
  check(scoreGuess("", r).points === 0, `${id} empty`);
  const s = scoreGuess("", r);
  check(s.outguessed === false, `${id} empty guess never out-guesses`);
  for (const g of FILLER) fill[g] += scoreGuess(g, r).you.base;
  const bot = s.bot;
  if (process.env.VERBOSE) console.log(`${id} ${r.tier.padEnd(10)} ans=${r.answer.norm.padEnd(12)} bot=${bot.word.padEnd(12)} ${bot.tier.padEnd(9)} | ` +
    FILLER.map((g) => `${g}:${scoreGuess(g, r).tier[0]}`).join(" "));
}
for (const g of FILLER) check(fill[g] / day.rounds.length <= 15, `'${g}' every round averages ${(fill[g] / day.rounds.length).toFixed(1)} base`);
for (const [a, b, want] of [["variable", "variables", true], ["calculate", "calculation", true], ["probability", "probabilities", true],
  ["expected", "expectation", true], ["the", "then", false], ["out", "over", false], ["same", "sample", false], ["prob", "probability", false]])
  check(sameFamily(a, b) === want, `sameFamily(${a}, ${b}) should be ${want}`);
const fake = { tier: "EASY", answer: { norm: "zero", display: "zero" },
  model: { top: [{ w: "0", p: 0.5 }], ranked: [["0", 0.5, 0.01], ["zero", 0.1, 0.01]], p_unseen: 1e-6, p_answer: 0.1 } };
check(scoreGuess("0", fake).tier === "exact", "'0' = 'zero'");
check(scoreGuess("Zero", fake).bot.tier === "exact", "bot '0' = 'zero'");
// rarer words are worth more: value is monotone in ChrisGPT's surprise
const byP = all => all.slice().sort((a, b) => b.model.p_answer - a.model.p_answer);
// spamming one generic CS109 word every round must not beat ChrisGPT
import { readdirSync } from "node:fs";
const all = readdirSync(new URL("rounds/", root)).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(new URL(`rounds/${f}`, root))));
const botAvg = all.reduce((t, r) => t + scoreGuess("", r).bot.base, 0) / all.length;
for (const g of ["probability", "distribution", "variable", "random", "data", "value", "number", "sample", "function", "x"]) {
  const avg = all.reduce((t, r) => t + scoreGuess(g, r).you.base, 0) / all.length;
  if (process.env.VERBOSE) console.log(`spam '${g}': ${avg.toFixed(1)} base/round (ChrisGPT ${botAvg.toFixed(1)})`);
  check(avg < 0.5 * botAvg, `spamming '${g}' averages ${avg.toFixed(1)} base vs ChrisGPT ${botAvg.toFixed(1)}`);
}
const curve = all.find((r) => r.answer.norm === "curve");
if (curve) check(scoreGuess("integral", curve).you.tier === "meaning" && scoreGuess("integral", curve).points > 0, "integral earns meaning points for curve");
const sorted = byP(all);
for (let i = 1; i < sorted.length; i++) check(wordValue(sorted[i]) >= wordValue(sorted[i - 1]), `value monotone at ${sorted[i].id}`);
const easy = { model: { p_answer: 0.86 } }, rare = { model: { p_answer: 0.01 } };
check(wordValue(easy) === 12 && wordValue(rare) === 76, `86% word = ${wordValue(easy)}, 1% word = ${wordValue(rare)} (want 12, 76)`);
console.log(`${day.rounds.length} game rounds + ${all.length} round files checked`);
console.log(fails ? `${fails} FAILURES` : "all checks passed");
process.exit(fails ? 1 : 0);
