"""Attach 'close in meaning' data to every round JSON (games + study), used by web/js/scoring.js.

round["meaning"] = {"near": [[word, cosine, [shared context words]], ...]}  (content words only,
sorted by similarity to the answer in Chris's lectures; see scripts/meaning.py)
usage: python scripts/add_meaning.py
"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from meaning import Meaning, FUNCTION

ROOT = Path(__file__).resolve().parent.parent
m = Meaning()
files = sorted((ROOT / "web/rounds").glob("*.json"))
for f in files:
    r = json.load(open(f))
    ans = r["answer"]["norm"]
    r["meaning"] = {"near": [[w, c, sh] for w, c, sh in m.neighbours(ans, 200)], "function_word": ans in FUNCTION}
    json.dump(r, open(f, "w"))
json.dump(sorted(FUNCTION), open(ROOT / "web/data/function_words.json", "w"))
print(len(files), "rounds updated")
