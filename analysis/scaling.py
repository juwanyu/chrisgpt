"""Scaling law for ChrisGPT: how fast does it learn Chris as it hears more lectures?

For each training size k (in lectures), train on k randomly chosen lectures and measure bits/word
on 3 lectures it never saw; repeat with several random draws. Fit

    L(N) = a * N^(-b) + c        (N = training words)

by least squares in a grid over c (for each c, log(L - c) is linear in log N, solved in closed form).
c is the model's estimate of Chris's IRREDUCIBLE entropy for this model family: bits per word it
would still be unsure of even with unlimited lectures. 95% CIs by bootstrapping the runs (L16).
"""
import json, math, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from model import WittenBellModel, sentences_from_words

ROOT = Path(__file__).resolve().parent.parent
lects = json.loads((ROOT / "data/lectures.json").read_text())
words = {k: [w for w in json.loads((ROOT / f"data/words/{k}.json").read_text())["words"] if w["s"] >= m["start"]]
         for k, m in lects.items()}
names = sorted(words)
rng = random.Random(109)
runs = []
for rep in range(4):
    test = rng.sample(names, 3)
    pool = [n for n in names if n not in test]
    rng.shuffle(pool)
    test_s = sentences_from_words([w for n in test for w in words[n]])
    for k in (1, 2, 4, 8, 12, 16, 20):
        if k > len(pool):
            continue
        train = [w for n in pool[:k] for w in words[n] + [{"w": "§."}]]
        s = sentences_from_words(train)
        m = WittenBellModel(order=4).fit_counts(s)
        m.beta = 4.0
        bpw = m.bits_per_word(test_s)
        runs.append({"rep": rep, "lectures": k, "words": m.total, "bits": bpw})
        print(f"rep {rep}  {k:2d} lectures  {m.total:7d} words  {bpw:.3f} bits/word", flush=True)


def fit(rs):
    xs = [math.log(r["words"]) for r in rs]; ys = [r["bits"] for r in rs]
    best = None
    for i in range(400):
        c = min(ys) * i / 400  # c must be below every observed loss
        ly = [math.log(y - c) for y in ys]
        n = len(xs); mx = sum(xs) / n; my = sum(ly) / n
        sxx = sum((x - mx) ** 2 for x in xs); sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ly))
        slope = sxy / sxx; inter = my - slope * mx
        a, b = math.exp(inter), -slope
        sse = sum((y - (a * math.exp(-b * x) + c)) ** 2 for x, y in zip(xs, ys))
        if best is None or sse < best[0]:
            best = (sse, a, b, c)
    return {"a": best[1], "b": best[2], "c": best[3], "sse": best[0]}


point = fit(runs)
boots = []
for _ in range(500):
    reps = [rng.randrange(4) for _ in range(4)]
    sample = [r for rep in reps for r in runs if r["rep"] == rep]
    boots.append(fit(sample))
ci = lambda key: [round(sorted(b[key] for b in boots)[12], 3), round(sorted(b[key] for b in boots)[487], 3)]
out = {"runs": runs, "fit": {k: round(v, 4) for k, v in point.items()}, "ci95": {k: ci(k) for k in ("b", "c")},
       "predict_bits_at": {str(n): round(point["a"] * n ** -point["b"] + point["c"], 3) for n in (10**5, 10**6, 10**7)}}
(ROOT / "results/scaling.json").write_text(json.dumps(out, indent=1))
print(json.dumps({k: out[k] for k in ("fit", "ci95", "predict_bits_at")}, indent=1))
