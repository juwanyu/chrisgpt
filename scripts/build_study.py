"""Study mode: for each lecture, 7 fill-in-the-blank rounds whose answers are CS109 terms.

Same honest setup as the daily game (each blank is predicted by a ChrisGPT that never saw that part
of the lecture), but the blanks are chosen to be course vocabulary, so playing = retrieval practice
on the real lecture (the "testing effect": practicing recall beats re-reading).

usage: python scripts/build_study.py [L03 L18 ...]   (default: every lecture)
"""
import json, math, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_daily as bd
from build_daily import load_all, fold_words, train, predict, find_window, clip_history, clip_bounds, has_camera, write_round, K_FOLDS
from model import UNK

ROOT = bd.ROOT
GLOSSARY = set("""probability probabilities conditional independent independence dependent bayes prior posterior likelihood
evidence event events outcome outcomes sample space permutations permutation combinations choose binomial bernoulli
geometric poisson exponential uniform normal gaussian beta multinomial distribution distributions variance deviation
expectation expected covariance correlation random variable variables discrete continuous density cumulative pmf pdf cdf
marginal joint inference sampling bootstrap bootstrapping hypothesis significance entropy information surprise
divergence estimate estimator maximum logistic regression sigmoid gradient derivative classifier classification
precision recall calibration parameters parameter theta lambda sigma network neural softmax diffusion noise reward
reinforcement policy simulation trials trial success successes failures mean median mutually exclusive complement
union intersection counting factorial algorithm recursion conjugate""".split())
CTX = (6.5, 9.5)


def main():
    only = sys.argv[1:] or None
    lects = load_all(only)
    all_lects = load_all()  # train on everything except the held-out chunk
    beta = 4.0
    index = []
    for lec, (meta, W) in sorted(lects.items()):
        n = len(W)
        cands = []
        for f in range(K_FOLDS):
            a, b = f * n // K_FOLDS, (f + 1) * n // K_FOLDS
            m = None
            for i in range(max(a, 8), b):
                t = W[i]
                if t["n"] not in GLOSSARY or t["p"] < 0.75:
                    continue
                j = find_window(W, i, *CTX, clean_start=True)
                if j is None:
                    continue
                hist = clip_history(W, j, i)
                if len(hist) < 4:
                    continue
                if m is None:
                    m = train(fold_words(all_lects, lec, f)[1], beta)
                dist = predict(m, hist)
                p = dist.get(t["n"], dist[UNK])
                cands.append({"lec": lec, "fold": f, "i": i, "j": j, "tier": "EASY", "hist": hist, "t0": W[j]["s"],
                              "ans": t["n"], "bits": -math.log2(p), "m": m, "dist": dist})
        # 7 rounds: distinct terms, spread through the lecture, easier first
        rng = random.Random(lec)
        rng.shuffle(cands)
        picked, used = [], set()
        for c in sorted(cands, key=lambda c: (c["ans"] in used, rng.random())):
            if c["ans"] in used or any(abs(c["t0"] - x["t0"]) < 120 for x in picked):
                continue
            c["cam"] = has_camera(meta, *clip_bounds(W, c["j"], c["i"]))
            picked.append(c); used.add(c["ans"])
            if len(picked) == 7:
                break
        picked.sort(key=lambda c: c["t0"])  # follow the lecture in order
        ids = []
        for k, c in enumerate(picked):
            dist = c["dist"]; p = dist.get(c["ans"], dist[UNK])
            rank = 1 + sum(1 for w, q in dist.items() if q > p and w != UNK)
            rid = f"study-{lec}-{k + 1}"
            write_round(lects, c, c["m"], dist, rank, rid, "STUDY")
            ids.append(rid)
        sd = ROOT / "web/study"; sd.mkdir(parents=True, exist_ok=True)
        json.dump({"date": f"study-{lec}", "mode": "study", "lecture": lec, "rounds": ids}, open(sd / f"{lec}.json", "w"))
        index.append({"id": lec, "num": meta["num"], "title": meta["title"], "date": meta["date"],
                      "terms": [c["ans"] for c in picked]})
        print(lec, meta["title"], "->", ", ".join(c["ans"] for c in picked), flush=True)
    idx_path = ROOT / "web/study/index.json"
    old = {x["id"]: x for x in json.loads(idx_path.read_text())["lectures"]} if idx_path.exists() else {}
    old.update({x["id"]: x for x in index})
    idx_path.write_text(json.dumps({"lectures": sorted(old.values(), key=lambda x: x["num"])}))


if __name__ == "__main__":
    main()
