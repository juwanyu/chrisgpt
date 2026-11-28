"""Does practicing a term with ChrisGPT study mode help students recall it? (randomized experiment)

Design: in study mode each player practices a RANDOM 7 of a lecture's 10 concept terms; the other 3 are
held out. The end-of-session quiz asks definition -> term for 3 practiced and 3 held-out terms.
Because practice is randomly assigned, the difference in recall is a causal effect of practicing.

Estimate (per player): d_i = recall(practiced) - recall(held out).
  * average treatment effect = mean d_i, with a bootstrap 95% CI over players (L16)
  * sign-flip permutation test: under H0 (practice does nothing) each d_i is equally likely +/- (L16)

Input: data/logs.jsonl (local) or a CSV export of the Supabase `quiz` table
(columns: player, lecture, term, practiced, correct).
usage: python analysis/recall_experiment.py [quiz.csv]
"""
import csv, json, random, sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
rng = random.Random(109)
truthy = lambda v: str(v).lower() in ("true", "t", "1")

if len(sys.argv) > 1:
    rows = [{"player": r["player"], "lecture": r["lecture"], "practiced": truthy(r["practiced"]), "correct": truthy(r["correct"])}
            for r in csv.DictReader(open(sys.argv[1]))]
else:
    rows = []
    for line in (ROOT / "data/logs.jsonl").read_text().splitlines():
        e = json.loads(line)
        if e.get("kind") == "quiz":
            rows.append({"player": e["p_player"], "lecture": e["p_lecture"], "practiced": bool(e["p_practiced"]), "correct": bool(e["p_correct"])})

per = defaultdict(lambda: {True: [], False: []})
for r in rows:
    per[(r["player"], r["lecture"])][r["practiced"]].append(r["correct"])
d = [sum(v[True]) / len(v[True]) - sum(v[False]) / len(v[False]) for v in per.values() if v[True] and v[False]]
tot = {p: [r["correct"] for r in rows if r["practiced"] == p] for p in (True, False)}
print(f"{len(rows)} quiz answers, {len(d)} complete sessions")
if tot[True] and tot[False]:
    print(f"recall on practiced terms: {sum(tot[True]) / len(tot[True]):.1%}   held-out terms: {sum(tot[False]) / len(tot[False]):.1%}")
out = {"answers": len(rows), "sessions": len(d)}
if len(d) >= 2:
    ate = sum(d) / len(d)
    boots = sorted(sum(rng.choice(d) for _ in d) / len(d) for _ in range(5000))
    perm = [sum(x * rng.choice((-1, 1)) for x in d) / len(d) for _ in range(20000)]
    p = (1 + sum(abs(x) >= abs(ate) for x in perm)) / (1 + len(perm))
    out.update({"effect": round(ate, 4), "ci95": [round(boots[125], 4), round(boots[4874], 4)], "p_two_sided": round(p, 5)})
    print(f"effect of practicing (within player): {ate:+.1%}  95% CI [{boots[125]:+.1%}, {boots[4874]:+.1%}]  permutation p = {p:.4f}")
(ROOT / "results/recall_experiment.json").write_text(json.dumps(out, indent=1))
