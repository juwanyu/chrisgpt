// Leaderboard + anonymous logging. Uses Supabase RPCs in production, the local server.py in dev.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

// local dev/tests (localhost) never touch the real database
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
const remote = !!(SUPABASE_URL && SUPABASE_ANON_KEY) && !isLocal;

async function rpc(fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const local = (path, body) => fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });

export async function getBoard(day, player) {
  if (!remote) return local(`/api/leaderboard?day=${day}&player=${encodeURIComponent(player)}`);
  const rows = await rpc("get_leaderboard", { p_day: day, p_player: player });
  return { entries: rows, total: rows[0]?.total ?? 0 };
}

export async function submitScore(day, player, name, score, exact, wins) {
  if (!remote) return local("/api/leaderboard", { day, player, name, score, exact, bits: wins });
  await rpc("submit_score", { p_day: day, p_player: player, p_name: name, p_score: score, p_exact: exact, p_wins: wins });
  return getBoard(day, player);
}

// fire-and-forget research logging; never blocks or breaks the game
export function logGuess(day, round, player, res, ms) {
  const row = { p_day: day, p_round: round.id, p_tier: round.tier, p_player: player, p_guess: res.guess || "",
                p_result: res.tier, p_points: res.points, p_bot: res.bot.points, p_ms: Math.round(ms) };
  (remote ? rpc("log_guess", row) : local("/api/log", { kind: "guess", ...row })).catch(() => {});
}
export function logSurvey(day, player, phase, answer) {
  const row = { p_player: player, p_day: day, p_phase: phase, p_answer: answer };
  (remote ? rpc("log_survey", row) : local("/api/log", { kind: "survey", ...row })).catch(() => {});
}
export async function surveyStats() {
  if (!remote) return local("/api/survey_stats");
  return rpc("survey_stats", {});
}
export function logQuiz(day, player, lecture, term, practiced, correct, ms) {
  const row = { p_day: day, p_player: player, p_lecture: lecture, p_term: term, p_practiced: practiced, p_correct: correct, p_ms: Math.round(ms) };
  (remote ? rpc("log_quiz", row) : local("/api/log", { kind: "quiz", ...row })).catch(() => {});
}
export async function quizStats() {
  if (!remote) return local("/api/quiz_stats");
  return rpc("quiz_stats", {});
}
