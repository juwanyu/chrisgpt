"""Round pool for random games: every game round with its tier, lecture and answer.

The site draws a fresh game from this pool on every load (one round per tier, EASY -> IMPOSSIBLE),
so there is no daily or fixed game order. Rounds come from build_concepts.py: every answer is a
CS109 term, and each tier hears fewer words than the one before.

usage: python scripts/build_pool.py  ->  web/games/pool.json
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


def title_gives_away(r):
    """The answer is in the lecture title, which is on the slide behind Chris: too easy for HARD+."""
    ans = r["answer"]["norm"]
    return any(ans[:5] == w[:5] for w in re.findall(r"[a-z]+", r["lecture"]["title"].lower()) if len(w) >= 4)


def main():
    rounds, missing = [], []
    for f in sorted((WEB / "rounds").glob("c[EMHI]*.json")):
        r = json.loads(f.read_text())
        media = [r.get(k) for k in ("clip", "reveal", "cam", "cam_reveal") if r.get(k)]
        if not all((WEB / m).exists() for m in media):
            missing.append(r["id"]); continue
        if r["tier"] in ("HARD", "IMPOSSIBLE") and title_gives_away(r):
            missing.append(r["id"] + "(title)"); continue
        rounds.append({"id": r["id"], "tier": r["tier"], "lec": r["lecture"]["id"], "ans": r["answer"]["norm"]})
    stats = json.loads((WEB / "games/concept_stats.json").read_text()).get("stats", {})
    json.dump({"stats": stats, "rounds": rounds}, open(WEB / "games/pool.json", "w"), separators=(",", ":"))
    tiers = {}
    for r in rounds: tiers[r["tier"]] = tiers.get(r["tier"], 0) + 1
    print(f"{len(rounds)} rounds {tiers}; skipped: {missing}")


if __name__ == "__main__":
    main()
