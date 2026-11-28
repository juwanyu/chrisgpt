"""Which smoothing wins? Five models, scored on lectures they never saw, with bootstrap CIs (CS109 L16).

Train on 19 lectures, test on 4 held-out lectures. Metric: cross-entropy in bits per word (L18).
Paired bootstrap over test sentences: resample sentences with replacement, recompute each model's
bits/word, 2000 times -> 95% confidence intervals and P(model A beats model B).
"""
import json, math, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from model import NGramModel, WittenBellModel, DirichletModel, sentences_from_words, EOS

ROOT = Path(__file__).resolve().parent.parent
lects = json.loads((ROOT / "data/lectures.json").read_text())
words = {k: [w for w in json.loads((ROOT / f"data/words/{k}.json").read_text())["words"] if w["s"] >= m["start"]]
         for k, m in lects.items()}
TEST = ["L05", "L12", "L18", "L23"]
train_s = sentences_from_words([w for k, W in sorted(words.items()) if k not in TEST for w in W + [{"w": "§."}]])
test_s = sentences_from_words([w for k in TEST for w in words[k]])
rng = random.Random(0)
shuffled = train_s[:]; rng.shuffle(shuffled)
cut = int(len(shuffled) * 0.9)


def per_sentence_bits(m):
    out = []
    for s in test_s:
        out.append((sum(-math.log2(m.prob(s[:i], t)) for i, t in enumerate(s + [EOS])), len(s) + 1))
    return out


models = {}
m = NGramModel(order=1, alpha=1.0).fit_counts(train_s); models["Unigram + Laplace (L14)"] = m
m = NGramModel(order=4, alpha=0.1).fit_counts(shuffled[:cut]).fit_lambdas(shuffled[cut:]); m.fit_counts(train_s)
models["4-gram, fixed mixture fit by EM"] = m
m = DirichletModel(order=4).fit_counts(train_s).fit_evidence(); models["4-gram Dirichlet, empirical Bayes"] = m
m = DirichletModel(order=4).fit_counts(shuffled[:cut])
for k in range(1, 4):  # held-out likelihood instead of evidence
    best = None
    for a in [0.5, 1, 2, 4, 8, 16, 32, 64, 128]:
        m.alphas[k] = a
        b = m.bits_per_word(shuffled[cut:cut + 1500])
        best = min(best or (b, a), (b, a))
    m.alphas[k] = best[1]
m.fit_counts(train_s); models["4-gram Dirichlet, held-out alpha"] = m
m = WittenBellModel(order=4).fit_counts(shuffled[:cut]).fit_lambdas(shuffled[cut:]); m.fit_counts(train_s)
models["4-gram Witten-Bell (alpha = beta*T(h))"] = m

scores = {name: per_sentence_bits(m) for name, m in models.items()}
names = list(scores)
B = 2000
boot = {n: [] for n in names}
N = len(test_s)
for _ in range(B):
    idx = [rng.randrange(N) for _ in range(N)]
    for n in names:
        bits = sum(scores[n][i][0] for i in idx); cnt = sum(scores[n][i][1] for i in idx)
        boot[n].append(bits / cnt)
res = {"test_lectures": TEST, "train_words": sum(len(s) for s in train_s), "test_words": sum(len(s) + 1 for s in test_s), "models": []}
best = "4-gram Witten-Bell (alpha = beta*T(h))"
for n in names:
    point = sum(b for b, _ in scores[n]) / sum(c for _, c in scores[n])
    v = sorted(boot[n])
    beats = sum(1 for a, b in zip(boot[best], boot[n]) if a < b) / B if n != best else None
    extra = {}
    mm = models[n]
    if hasattr(mm, "alphas"): extra["alphas"] = [round(a, 2) for a in mm.alphas[1:]]
    if hasattr(mm, "beta"): extra["beta"] = mm.beta
    if n.startswith("4-gram, fixed"): extra["lambdas"] = [round(l, 3) for l in mm.lambdas]
    res["models"].append({"name": n, "bits_per_word": round(point, 3), "perplexity": round(2 ** point, 1),
                          "ci95": [round(v[int(.025 * B)], 3), round(v[int(.975 * B)], 3)],
                          "p_wittenbell_better": beats, **extra})
    print(f"{n:42s} {point:6.3f} bits/word  ppl {2**point:6.1f}  95% CI [{v[int(.025*B)]:.3f}, {v[int(.975*B)]:.3f}]"
          + (f"  P(WB better)={beats:.3f}" if beats is not None else "") + f"  {extra}")
(ROOT / "results/models.json").write_text(json.dumps(res, indent=1))
