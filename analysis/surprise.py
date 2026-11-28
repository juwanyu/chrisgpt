"""Surprise maps + key terms for every lecture (the study tool), and a test of the hypothesis
"Chris gets unpredictable exactly where new concepts are introduced".

* Leave-one-lecture-out: each lecture is scored by a ChrisGPT trained on the OTHER 22 lectures.
  surprise(word) = -log2 P(word | previous words)  (CS109 L18)
* Key terms of a lecture = words with the largest contribution to KL(lecture || rest of course):
      KL = sum_w p_L(w) log2( p_L(w) / p_rest(w) )      (add-1 smoothed; content words only)
* Hypothesis test: is mean surprise in the 20 s after a key term's FIRST mention higher than at
  random moments of the same lecture? Permutation test (L16): shuffle "first mention" times.
"""
import json, math, random, sys
from collections import Counter
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from model import WittenBellModel, sentences_from_words, norm, EOS

ROOT = Path(__file__).resolve().parent.parent
STOP = set("""a an the and or but if so of to in on at by for with from as is are was were be been being it its this that
these those i you he she we they me him her us them my your our their do does did have has had not no yes um uh like just
okay ok right well oh yeah gonna can will would could should there here what which who how when where why all any some
one two three going get got let say said says know think thing things way really kind sort actually basically little bit
lot gotta wanna want see look go make made take put mean very much more most also then than now time over out up down
about into because over only even still back other another same different good great nice sure maybe probably""".split())
lects = json.loads((ROOT / "data/lectures.json").read_text())
words = {k: [w for w in json.loads((ROOT / f"data/words/{k}.json").read_text())["words"] if w["s"] >= m["start"]]
         for k, m in lects.items()}
for W in words.values():
    for w in W:
        w["n"] = norm(w["w"])
rng = random.Random(7)
out_dir = ROOT / "web/lectures"; out_dir.mkdir(parents=True, exist_ok=True)
summary, gaps_all = [], []
for lec in sorted(words):
    W = words[lec]
    train = [w for k, V in sorted(words.items()) if k != lec for w in V + [{"w": "§."}]]
    m = WittenBellModel(order=4).fit_counts(sentences_from_words(train)); m.beta = 4.0
    hist, sur = [], []
    for w in W:  # per-word surprise, sentence-internal history like the model was trained
        if w["n"]:
            sur.append((w["s"], -math.log2(m.prob(hist, w["n"]))))
            hist.append(w["n"])
        if w["w"].rstrip().endswith((".", "?", "!")):
            hist = []
    # 30 s bins, smoothed over +-1 bin
    t0, t1 = W[0]["s"], W[-1]["e"]
    nb = int((t1 - t0) // 30) + 1
    sums, cnts = [0.0] * nb, [0] * nb
    for t, s in sur:
        b = int((t - t0) // 30); sums[b] += s; cnts[b] += 1
    raw = [sums[i] / cnts[i] if cnts[i] >= 10 else None for i in range(nb)]
    smooth = []
    for i in range(nb):
        vals = [raw[j] for j in (i - 1, i, i + 1) if 0 <= j < nb and raw[j] is not None]
        smooth.append(round(sum(vals) / len(vals), 3) if vals else None)
    # key terms by KL contribution
    cl = Counter(w["n"] for w in W if w["n"])
    cr = Counter(w["n"] for k, V in words.items() if k != lec for w in V if w["n"])
    nl, nr, V = sum(cl.values()), sum(cr.values()), len(set(cl) | set(cr))
    kl = {w: (c / nl) * math.log2(((c + 1) / (nl + V)) / ((cr[w] + 1) / (nr + V)))
          for w, c in cl.items() if c >= 4 and w.isalpha() and len(w) >= 4 and w not in STOP}
    terms = sorted(kl, key=lambda w: -kl[w])[:12]
    first = {}
    for w in W:
        if w["n"] in terms and w["n"] not in first:
            first[w["n"]] = w["s"]
    # hypothesis test: surprise in the 20 s after first mentions vs random moments
    def window_mean(ts):
        vals = [s for t, s in sur if any(0 <= t - x <= 20 for x in ts)]
        return sum(vals) / len(vals) if vals else None
    obs = window_mean(list(first.values()))
    base = sum(s for _, s in sur) / len(sur)
    perm = []
    for _ in range(300):
        fake = [rng.uniform(t0, t1 - 20) for _ in first]
        perm.append(window_mean(fake))
    p = (1 + sum(1 for x in perm if x is not None and x >= obs)) / (1 + len(perm))
    gaps_all.append(obs - base)
    # top 5 study moments: highest-surprise 30 s bins with real speech (>= 15 words), >= 3 min apart
    peaks = []
    for i in sorted((i for i in range(nb) if smooth[i] is not None and cnts[i] >= 15), key=lambda i: -smooth[i]):
        if all(abs(i - j) >= 6 for j in peaks):
            peaks.append(i)
        if len(peaks) == 5:
            break
    def snippet(i):
        a, b = t0 + i * 30, t0 + (i + 1) * 30
        return " ".join(w["w"] for w in W if a <= w["s"] < b)[:160]
    meta = lects[lec]
    data = {"id": lec, "num": meta["num"], "title": meta["title"], "date": meta["date"], "start": round(t0, 1),
            "bin_s": 30, "bits": smooth, "mean_bits": round(base, 3),
            "key_terms": [{"w": w, "kl": round(kl[w], 5), "count": cl[w], "first_s": round(first.get(w, 0), 1)} for w in terms],
            "peaks": [{"t": round(t0 + i * 30, 1), "bits": smooth[i], "text": snippet(i)} for i in sorted(peaks)],
            "concept_test": {"mean_after_first_mention": round(obs, 3), "lecture_mean": round(base, 3), "p_value": round(p, 4)}}
    (out_dir / f"{lec}.json").write_text(json.dumps(data))
    summary.append({k: data[k] for k in ("id", "num", "title", "date", "mean_bits")} | {"key_terms": terms[:6], "p": round(p, 4), "gap": round(obs - base, 3)})
    print(f"{lec} {meta['title'][:28]:28s} mean {base:.2f} bits | after new concepts {obs:.2f} (p={p:.3f}) | terms: {', '.join(terms[:6])}", flush=True)
# pooled: is the gap positive across lectures? sign test + mean gap
pos = sum(1 for g in gaps_all if g > 0)
n = len(gaps_all)
p_sign = sum(math.comb(n, k) for k in range(pos, n + 1)) / 2 ** n
res = {"lectures": summary, "mean_gap_bits": round(sum(gaps_all) / n, 3), "lectures_with_positive_gap": pos, "n": n, "sign_test_p": p_sign}
(out_dir / "index.json").write_text(json.dumps(res))
(ROOT / "results/surprise.json").write_text(json.dumps(res, indent=1))
print(f"\nPOOLED: surprise is higher after new concepts in {pos}/{n} lectures, mean +{res['mean_gap_bits']} bits, sign test p = {p_sign:.2e}")
