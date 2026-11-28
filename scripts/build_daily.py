"""Build a ChrisGPT daily challenge: 7 rounds, Easy -> Impossible, across all lectures.

Honest evaluation: each lecture is cut into 10 time chunks; a target inside chunk f is predicted
by a model trained on ALL other lectures plus the other 9 chunks of its own lecture (with a buffer),
so ChrisGPT never saw the sentence it's asked about.

Difficulty = bits of surprise for the real answer, -log2 P(answer | words in the clip),
and harder rounds give LESS context (ChrisGPT only gets the words you hear, too):
    EASY 0.3-2 bits, 7-9 s      MEDIUM 2-4 bits, 5-6.5 s
    HARD 4-7 bits, 3-4 s        IMPOSSIBLE 7-11 bits, ~2 s

usage: python scripts/build_daily.py 2026-11-27 [--lectures L03 L04 ...]
"""
import json, math, random, subprocess, sys
from pathlib import Path
from model import WittenBellModel, norm, sentences_from_words, explain, BOS, EOS, UNK
from camera import panel_frame, features, is_closeup, PANEL

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = "/Users/justinyu/bin/ffmpeg"
TIERS = [  # name, min bits, max bits, context seconds, min words of history
    ("EASY", 0.3, 2.0, (7.0, 9.0), 4),
    ("MEDIUM", 2.0, 4.0, (5.0, 6.5), 3),
    ("HARD", 4.0, 7.0, (3.0, 4.0), 3),
    ("IMPOSSIBLE", 7.0, 11.0, (1.6, 2.4), 2),
]
SLOTS = ["EASY", "EASY", "MEDIUM", "MEDIUM", "HARD", "HARD", "IMPOSSIBLE"]
STOP = set("""a an the and or but if so of to in on at by for with from as is are was were be been being
it its this that these those i you he she we they me him her us them my your our their do does did
have has had not no yes um uh like just okay ok right well oh yeah gonna can will would could should
there here what which who how when where why all any some one two three going get got let""".split())
MAX_GAP, MIN_RATE, K_FOLDS, BUFFER_S = 0.7, 2.3, 10, 20.0


def load_all(only=None):
    meta = json.loads((ROOT / "data/lectures.json").read_text())
    lects = {}
    for lec, m in sorted(meta.items()):
        if only and lec not in only:
            continue
        wf = ROOT / f"data/words/{lec}.json"
        if not wf.exists():
            continue
        W = [w for w in json.loads(wf.read_text())["words"] if w["s"] >= m["start"]]
        for i, w in enumerate(W):
            w["i"], w["n"] = i, norm(w["w"])
        lects[lec] = (m, W)
    return lects


def ends_sentence(w):
    return w["w"].rstrip().endswith((".", "?", "!"))


def clip_history(W, j, i):
    """Normalized words heard in the clip W[j:i], from the last sentence break on."""
    hist = []
    for w in W[j:i]:
        if w["n"]:
            hist.append(w["n"])
        if ends_sentence(w):
            hist = []
    return hist


def find_window(W, i, lo, hi, clean_start):
    if i == 0 or W[i]["s"] - W[i - 1]["e"] > MAX_GAP:
        return None
    for j in range(i - 2, max(i - 60, -1), -1):
        dur = W[i - 1]["e"] - W[j]["s"]
        if dur > hi:
            return None
        if j + 1 < i and W[j + 1]["s"] - W[j]["e"] > MAX_GAP:
            return None  # a pause inside the clip
        clean = (not clean_start or j == 0 or W[j - 1]["w"].rstrip()[-1:] in ".?!,"
                 or W[j]["s"] - W[j - 1]["e"] > 0.35)
        if dur >= lo and clean and (i - j) / dur >= MIN_RATE:
            return j
    return None


def train(words, beta=None):
    sents = sentences_from_words(words)
    m = WittenBellModel(order=4, alpha=0.1)
    if beta is None:
        random.Random(0).shuffle(sents)
        cut = int(len(sents) * 0.9)
        m.fit_counts(sents[:cut]).fit_lambdas(sents[cut:])
        beta = m.beta
    m.fit_counts(sents)
    m.beta = beta
    return m


def p_next(m, hist, w):
    """P(w | hist), renormalized so that a word (not end-of-sentence) must come next."""
    return m.prob(hist, w) / max(1e-12, 1.0 - m.prob(hist, EOS))


def fold_words(lects, lec, f):
    meta, W = lects[lec]
    n = len(W)
    a, b = f * n // K_FOLDS, (f + 1) * n // K_FOLDS
    lo, hi = W[a]["s"] - BUFFER_S, W[b - 1]["e"] + BUFFER_S
    train_words = [w for w in W if not (lo <= w["s"] <= hi)]
    for other, (_, W2) in lects.items():
        if other != lec:
            train_words += [{"w": "§."}] + W2  # sentence break between lectures
    return (a, b), train_words


def candidates(lects):
    # fit the smoothing strength once, by maximum likelihood on held-out text
    all_words = [w for _, W in lects.values() for w in W]
    # how common each word is across all lectures: hard rounds must end on a word people
    # can't just default to ("over", "out", "way" are too guessable for HARD/IMPOSSIBLE)
    from collections import Counter
    freq = Counter(w["n"] for w in all_words if w["n"])
    common_rank = {w: r for r, (w, _) in enumerate(freq.most_common())}
    beta = train(all_words).beta
    out, cv_ll, cv_n = [], 0.0, 0
    for lec, (meta, W) in lects.items():
        counts = {t[0]: 0 for t in TIERS}
        for f in range(K_FOLDS):
            (a, b), tw = fold_words(lects, lec, f)
            m = train(tw, beta)
            for s in sentences_from_words(W[a:b]):
                for k, tok in enumerate(s + [EOS]):
                    cv_ll += math.log2(m.prob(s[:k], tok)); cv_n += 1
            for i in range(max(a, 8), b):
                t = W[i]
                if not t["n"].isalpha() or len(t["n"]) < 3 or t["n"] in STOP or t["p"] < 0.7:
                    continue
                rarity = common_rank.get(t["n"], 10**6)
                for name, lo_b, hi_b, (lo_s, hi_s), min_hist in TIERS:
                    if name == "HARD" and rarity < 150:
                        continue
                    if name == "IMPOSSIBLE" and (rarity < 400 or len(t["n"]) < 5):
                        continue
                    j = find_window(W, i, lo_s, hi_s, clean_start=name in ("EASY", "MEDIUM"))
                    if j is None:
                        continue
                    hist = clip_history(W, j, i)
                    if len(hist) < min_hist:
                        continue
                    bits = -math.log2(max(1e-12, p_next(m, hist, t["n"])))
                    if lo_b <= bits < hi_b:
                        out.append({"lec": lec, "fold": f, "i": i, "j": j, "tier": name, "bits": bits,
                                    "hist": hist, "t0": W[j]["s"], "ans": t["n"]})
                        counts[name] += 1
        print(lec, meta["title"], counts)
    return out, {"cv_bits_per_word": -cv_ll / cv_n, "cv_words": cv_n, "beta": beta,
                 "train_words": len(all_words), "lectures": len(lects)}


def predict(m, hist):
    d = m.distribution(hist)
    d.pop(EOS, None); d.pop(BOS, None)
    z = sum(d.values())
    return {w: p / z for w, p in d.items()}


def cut(meta, t0, t1, path):
    subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", f"{t0:.3f}", "-to", f"{t1:.3f}", "-i", meta["video"],
                    "-vf", f"crop={meta['crop']},scale=960:-2", "-c:v", "libx264", "-preset", "slow",
                    "-crf", "24", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "128k",
                    "-af", "loudnorm=I=-16:TP=-1.5", str(path)], check=True)


def clip_bounds(W, j, i):
    prev_end = W[j - 1]["e"] if j > 0 else 0.0
    return max(prev_end + 0.02, W[j]["s"] - 0.15), W[i]["s"] - 0.03


def has_camera(meta, t0, t1):
    """Chris is on the close-up camera at the start, middle and end of the clip."""
    return all(is_closeup(features(panel_frame(meta["video"], t))) for t in (t0 + 0.2, (t0 + t1) / 2, t1 - 0.2))


def cut_cam(meta, t0, t1, path):
    subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", f"{t0:.3f}", "-to", f"{t1:.3f}", "-i", meta["video"],
                    "-vf", f"crop={PANEL},scale=480:-2", "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "26",
                    "-movflags", "+faststart", str(path)], check=True)


def write_round(lects, c, m, dist, rank, rid, slot):
    meta, W = lects[c["lec"]]
    i, j = c["i"], c["j"]
    target, ctx = W[i], W[j:i]
    t_start, t_end = clip_bounds(W, j, i)  # never start mid-word
    media = ROOT / "web/media"; media.mkdir(parents=True, exist_ok=True)
    cut(meta, t_start, t_end, media / f"{rid}.mp4")
    r0 = max(t_start, ctx[-min(4, len(ctx))]["s"] - 0.1)
    r1 = target["e"] + 0.35
    cut(meta, r0, r1, media / f"{rid}_reveal.mp4")
    cam = c.get("cam", False)
    if cam:
        cut_cam(meta, t_start, t_end, media / f"{rid}_cam.mp4")
        cut_cam(meta, r0, r1, media / f"{rid}_cam_reveal.mp4")
    ranked = sorted(((w, p) for w, p in dist.items() if w != UNK), key=lambda kv: -kv[1])
    ans = target["n"]
    p_ans = dist.get(ans, dist[UNK])
    rnd = {
        "id": rid, "slot": slot, "tier": c["tier"],
        "lecture": {"id": c["lec"], "num": meta["num"], "title": meta["title"], "date": meta["date"],
                    "outfit": meta.get("outfit")},
        "clip": f"media/{rid}.mp4", "reveal": f"media/{rid}_reveal.mp4",
        "cam": f"media/{rid}_cam.mp4" if cam else None,
        "cam_reveal": f"media/{rid}_cam_reveal.mp4" if cam else None,
        "duration": round(t_end - t_start, 3), "at": round(target["s"], 1),
        "words": [{"w": w["w"], "s": round(w["s"] - t_start, 3), "e": round(w["e"] - t_start, 3)} for w in ctx],
        "answer": {"display": target["w"].strip(".,?!\"'"), "norm": ans},
        "model": {
            "history": c["hist"], "p_answer": p_ans, "rank_answer": rank, "bits_answer": -math.log2(p_ans),
            "top": [{"w": w, "p": round(p, 6)} for w, p in ranked[:5]],
            # [word, P(word | context), P(word) anywhere]; an array keeps the order exact in JS
            "ranked": [[w, round(p, 8), round(m.unigram.get(w, 0) / m.total, 8)] for w, p in ranked],
            "p_unseen": dist[UNK],
            "entropy_bits": -sum(p * math.log2(p) for p in dist.values() if p > 0),
            "beta": m.beta, "train_words": m.total, "vocab": len(m.vocab),
            "explain_answer": explain(m, c["hist"], ans),
        },
    }
    (ROOT / "web/rounds").mkdir(parents=True, exist_ok=True)
    json.dump(rnd, open(ROOT / f"web/rounds/{rid}.json", "w"))
    return rnd


def pick_day(lects, cands, seed, beta):
    rng = random.Random(seed)
    chosen, used_lec, used_ans, models = [], [], set(), {}
    for slot in SLOTS:
        pool = [c for c in cands if c["tier"] == slot]
        rng.shuffle(pool)
        # prefer lectures not used yet today, then longer in-clip sentences
        pool.sort(key=lambda c: (used_lec.count(c["lec"]), -min(len(c["hist"]), 8)))
        fallback, checked, pick = None, 0, None
        for c in pool[:300]:
            if c["ans"] in used_ans or any(c["lec"] == x["lec"] and abs(c["t0"] - x["t0"]) < 90 for _, x, *_ in chosen):
                continue
            key = (c["lec"], c["fold"])
            if key not in models:
                models[key] = train(fold_words(lects, *key)[1], beta)
            m = models[key]
            dist = predict(m, c["hist"])
            p = dist.get(c["ans"], dist[UNK])
            rank = 1 + sum(1 for w, q in dist.items() if q > p and w != UNK)
            if slot == "IMPOSSIBLE" and rank > 200:
                continue
            meta, W = lects[c["lec"]]
            c["cam"] = has_camera(meta, *clip_bounds(W, c["j"], c["i"]))
            pick = (slot, c, m, dist, rank)
            fallback = fallback or pick
            checked += 1
            if c["cam"] or checked >= 25:  # prefer clips where Chris is on camera
                break
        pick = pick if pick and pick[1].get("cam") else fallback
        if pick:
            chosen.append(pick)
            used_lec.append(pick[1]["lec"]); used_ans.add(pick[1]["ans"])
    return chosen


def main():
    day = sys.argv[1]
    only = sys.argv[3:] if len(sys.argv) > 2 and sys.argv[2] == "--lectures" else None
    lects = load_all(only)
    cands, stats = candidates(lects)
    print("candidates:", {t[0]: sum(1 for c in cands if c["tier"] == t[0]) for t in TIERS}, stats)
    chosen = pick_day(lects, cands, seed=day, beta=stats["beta"])
    rounds = []
    for k, (slot, c, m, dist, rank) in enumerate(chosen):
        rid = f"{day}-{k + 1}"
        r = write_round(lects, c, m, dist, rank, rid, slot)
        rounds.append(rid)
        print(f"{rid} {slot:10s} {c['lec']} {r['duration']:4.1f}s {c['bits']:5.2f} bits rank {rank:3d}  "
              f"{'CAM' if r['cam'] else '   '} …{' '.join(w['w'] for w in r['words'])[-50:]} [{r['answer']['display']}]")
    days = ROOT / "web/days"; days.mkdir(parents=True, exist_ok=True)
    json.dump({"date": day, "rounds": rounds, "stats": stats}, open(days / f"{day}.json", "w"), indent=1)
    idx = days / "index.json"
    known = json.loads(idx.read_text())["days"] if idx.exists() else []
    json.dump({"days": sorted(set(known + [day]))}, open(idx, "w"))


if __name__ == "__main__":
    main()
