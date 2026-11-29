"""Concept rounds: every blank is a CS109 term, and harder tiers hear fewer words.

Why: blanks on any word ("details" after "devil in the") teach nothing and idioms make HARD and
IMPOSSIBLE guessable. Here the answer is always course vocabulary (likelihood, variance, Poisson,
posterior, ...), so every round is retrieval practice on a real concept, and difficulty comes from
how much of the sentence you get to hear:

    tier         words heard   max clip   bits of surprise for ChrisGPT
    EASY         16-26         11 s       0-3     (the sentence nearly gives it away)
    MEDIUM        9-13          6 s       1.5-6
    HARD          5-7           3.2 s     3.5-9
    IMPOSSIBLE    3-4           1.8 s     6+      (a second or two of Chris, mid-sentence)

Same honest setup as build_daily.py: a target is predicted by a model trained on every other
lecture plus the other 9 chunks of its own lecture, so ChrisGPT never saw the sentence.

usage: python scripts/build_concepts.py [PER_TIER]   -> web/rounds/c*.json, web/media/c*.mp4
then:  python scripts/build_pool.py
"""
import json, math, random, sys
from collections import Counter, defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_daily import (ROOT, MAX_GAP, K_FOLDS, load_all, fold_words, train, predict, p_next,
                         clip_history, clip_bounds, has_camera, write_round, ends_sentence)
from model import UNK

GLOSSARY = json.loads((ROOT / "web/data/glossary.json").read_text())
# glossary words that are too everyday to be "the concept" of a round
TOO_GENERIC = set("""probability probabilities random sample space event events outcome outcomes trial trials
variable variables distribution distributions mean evidence surprise noise information maximum choose counting
network algorithm recursion reward estimate""".split())
CONCEPTS = set(GLOSSARY) - TOO_GENERIC

TIERS = [  # name, words heard (lo, hi), max clip seconds, bits (lo, hi), clean sentence start
    ("EASY", (16, 26), 11.0, (0.0, 3.0), True),
    ("MEDIUM", (9, 13), 6.0, (1.5, 6.0), True),
    ("HARD", (5, 7), 3.2, (3.5, 9.0), False),
    ("IMPOSSIBLE", (3, 4), 1.8, (6.0, 99.0), False),
]
PREFIX = {"EASY": "cE", "MEDIUM": "cM", "HARD": "cH", "IMPOSSIBLE": "cI"}
MAX_PER_ANSWER = 3  # per tier, so one game isn't always "variance"


MIN_S = {"EASY": 4.0, "MEDIUM": 2.5, "HARD": 1.3, "IMPOSSIBLE": 0.8}  # long enough to actually hear


def window(W, i, lo, hi, max_s, clean, min_s=0.0):
    """Start index j so the clip W[j:i] has lo..hi words, no pauses, and runs straight into the answer."""
    if i < hi + 1 or W[i]["s"] - W[i - 1]["e"] > MAX_GAP:
        return None
    best = None
    for k in range(1, hi + 1):
        j = i - k
        if k > 1 and W[j + 1]["s"] - W[j]["e"] > MAX_GAP:  # a pause inside the clip
            break
        if not W[j]["n"]:
            break
        if W[i - 1]["e"] - W[j]["s"] > max_s:
            break
        if k < lo or W[i - 1]["e"] - W[j]["s"] < min_s:
            continue
        starts_clean = j == 0 or ends_sentence(W[j - 1]) or W[j - 1]["w"].rstrip()[-1:] == "," \
            or W[j]["s"] - W[j - 1]["e"] > 0.35
        if clean and not starts_clean:
            continue
        best = j
        if not clean:
            break  # hard tiers: the shortest window that fits
    return best


def candidates(lects, beta):
    out = []
    for lec, (meta, W) in lects.items():
        counts = Counter()
        for f in range(K_FOLDS):
            a, b = f * len(W) // K_FOLDS, (f + 1) * len(W) // K_FOLDS
            m = None
            for i in range(max(a, 30), b):
                t = W[i]
                if t["n"] not in CONCEPTS or t["p"] < 0.7:
                    continue
                for name, (lo, hi), max_s, (lo_b, hi_b), clean in TIERS:
                    j = window(W, i, lo, hi, max_s, clean, MIN_S[name])
                    if j is None:
                        continue
                    hist = clip_history(W, j, i)
                    if len(hist) < min(lo, 2):
                        continue
                    if m is None:
                        m = train(fold_words(lects, lec, f)[1], beta)
                    bits = -math.log2(max(1e-12, p_next(m, hist, t["n"])))
                    if lo_b <= bits < hi_b:
                        out.append({"lec": lec, "fold": f, "i": i, "j": j, "tier": name, "bits": bits,
                                    "hist": hist, "t0": W[j]["s"], "ans": t["n"]})
                        counts[name] += 1
        print(lec, meta["title"], dict(counts), flush=True)
    return out


def main():
    per_tier = int(sys.argv[1]) if len(sys.argv) > 1 else 50
    lects = load_all()
    all_words = [w for _, W in lects.values() for w in W]
    beta = train(all_words).beta
    cands = candidates(lects, beta)
    print("candidates:", Counter(c["tier"] for c in cands))
    old = json.loads((ROOT / "web/games/g001.json").read_text()).get("stats", {}) if (ROOT / "web/games/g001.json").exists() else {}
    stats = {**old, "beta": beta, "lectures": len(lects), "concepts": len(CONCEPTS)}

    rng = random.Random(109)
    used_clips, models, written = [], {}, Counter()
    for name, *_ in TIERS:
        pool = [c for c in cands if c["tier"] == name]
        rng.shuffle(pool)
        per_ans, per_lec = Counter(), Counter()
        # spread across answers and lectures first; among those, prefer Chris on camera
        picked = 0
        while picked < per_tier and pool:
            pool.sort(key=lambda c: (per_ans[c["ans"]], per_lec[c["lec"]]))
            c = pool.pop(0)
            if per_ans[c["ans"]] >= MAX_PER_ANSWER:
                continue
            if any(c["lec"] == l and abs(c["t0"] - t) < 30 for l, t in used_clips):
                continue
            meta, W = lects[c["lec"]]
            c["cam"] = has_camera(meta, *clip_bounds(W, c["j"], c["i"]))
            key = (c["lec"], c["fold"])
            if key not in models:
                models[key] = train(fold_words(lects, *key)[1], beta)
            m = models[key]
            dist = predict(m, c["hist"])
            p = dist.get(c["ans"], dist[UNK])
            rank = 1 + sum(1 for w, q in dist.items() if q > p and w != UNK)
            rid = f"{PREFIX[name]}{picked + 1:03d}"
            r = write_round(lects, c, m, dist, rank, rid, name)
            r["concept"] = {"term": c["ans"], "define": GLOSSARY[c["ans"]]}
            json.dump(r, open(ROOT / f"web/rounds/{rid}.json", "w"))
            per_ans[c["ans"]] += 1; per_lec[c["lec"]] += 1
            used_clips.append((c["lec"], c["t0"]))
            picked += 1; written[name] += 1
            print(f"{rid} {name:10s} {c['lec']} {len(r['words']):2d}w {r['duration']:4.1f}s {c['bits']:5.2f}b "
                  f"rank {rank:4d} {'CAM' if c['cam'] else '   '} …{' '.join(w['w'] for w in r['words'])[-60:]} "
                  f"[{r['answer']['display']}]", flush=True)
    (ROOT / "web/games").mkdir(exist_ok=True)
    json.dump({"stats": stats}, open(ROOT / "web/games/concept_stats.json", "w"))
    print("written:", dict(written))


if __name__ == "__main__":
    main()
