"""Build a library of ChrisGPT games (7 rounds each, Easy -> Impossible) for unlimited play.

Candidates are computed once (same honest cross-validated setup as build_daily.py); games are then
filled one after another so that no clip appears in two games and each game spreads across lectures.

usage: python scripts/build_games.py [N_GAMES]
"""
import json, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_daily import (ROOT, SLOTS, load_all, candidates, fold_words, train, predict, clip_bounds,
                         has_camera, write_round)
from model import UNK


def main():
    n_games = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    lects = load_all()
    cands, stats = candidates(lects)
    rng = random.Random(109)
    rng.shuffle(cands)
    used_clips = []  # (lecture, start time) of every clip already in a game
    models = {}
    games = []
    for g in range(n_games):
        gid = f"g{g + 1:03d}"
        chosen, used_ans, used_lec = [], set(), []
        for slot in SLOTS:
            pool = [c for c in cands if c["tier"] == slot]
            pool.sort(key=lambda c: (used_lec.count(c["lec"]), -min(len(c["hist"]), 8), rng.random()))
            pick, fallback, checked = None, None, 0
            for c in pool:
                if c["ans"] in used_ans:
                    continue
                if any(c["lec"] == l and abs(c["t0"] - t) < 45 for l, t in used_clips):
                    continue
                key = (c["lec"], c["fold"])
                if key not in models:
                    models[key] = train(fold_words(lects, *key)[1], stats["beta"])
                m = models[key]
                dist = predict(m, c["hist"])
                p = dist.get(c["ans"], dist[UNK])
                rank = 1 + sum(1 for w, q in dist.items() if q > p and w != UNK)
                if slot == "IMPOSSIBLE" and rank > 200:
                    continue
                meta, W = lects[c["lec"]]
                c["cam"] = has_camera(meta, *clip_bounds(W, c["j"], c["i"]))
                cur = (slot, c, m, dist, rank)
                fallback = fallback or cur
                checked += 1
                if c["cam"] or checked >= 12:  # prefer clips where Chris is on camera
                    pick = cur if c["cam"] else fallback
                    break
            pick = pick or fallback
            if not pick:
                continue
            chosen.append(pick)
            used_ans.add(pick[1]["ans"]); used_lec.append(pick[1]["lec"])
            used_clips.append((pick[1]["lec"], pick[1]["t0"]))
        if len(chosen) < len(SLOTS):
            print(f"{gid}: ran out of fresh clips, stopping at {g} games"); break
        ids = []
        for k, (slot, c, m, dist, rank) in enumerate(chosen):
            rid = f"{gid}-{k + 1}"
            write_round(lects, c, m, dist, rank, rid, slot)
            ids.append(rid)
        gd = ROOT / "web/games"; gd.mkdir(parents=True, exist_ok=True)
        json.dump({"date": gid, "game": gid, "rounds": ids, "stats": stats}, open(gd / f"{gid}.json", "w"))
        games.append(gid)
        print(gid, " | ".join(f"{s[0]} {c['lec']} {c['ans']}" for s, c, *_ in chosen), flush=True)
    json.dump({"games": games}, open(ROOT / "web/games/index.json", "w"))


if __name__ == "__main__":
    main()
