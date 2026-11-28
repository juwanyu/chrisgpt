"""How well do Panopto's auto-captions handle CS109 vocabulary?

Align Panopto's caption words with our Whisper transcript (difflib sequence alignment on normalized
tokens), then look at every place one system says a CS109 term and the other says something else.
"""
import json, re, sys
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from model import norm
from build_study import GLOSSARY

ROOT = Path(__file__).resolve().parent.parent
lects = json.loads((ROOT / "data/lectures.json").read_text())


def srt_words(path):
    t = path.read_text(errors="ignore")
    out = []
    for a, b, body in re.findall(r"(\d\d:\d\d:\d\d,\d+) --> (\d\d:\d\d:\d\d,\d+)\n(.*?)(?:\n\n|\Z)", t, re.S):
        h, m, s = a.replace(",", ".").split(":"); t0 = int(h) * 3600 + int(m) * 60 + float(s)
        for w in re.sub(r"<[^>]+>", "", body).split():
            n = norm(w)
            if n:
                out.append((n, t0))
    return out


tot_terms = tot_terms_bad = 0
confusions = Counter()
per_term = defaultdict(lambda: [0, 0])
disagreements = []
overall_same = overall_n = 0
for lec, meta in sorted(lects.items()):
    pw = [(n, t) for n, t in srt_words(ROOT / f"data/captions/{lec}.srt") if t >= meta["start"]]
    ww = [(norm(w["w"]), w["s"], w["e"]) for w in json.loads((ROOT / f"data/words/{lec}.json").read_text())["words"]
          if w["s"] >= meta["start"] and norm(w["w"])]
    a, b = [x[0] for x in pw], [x[0] for x in ww]
    sm = SequenceMatcher(None, a, b, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            overall_same += i2 - i1
            for x in b[j1:j2]:
                if x in GLOSSARY:
                    tot_terms += 1; per_term[x][0] += 1
        elif tag == "replace":
            for k in range(max(i2 - i1, j2 - j1)):
                pa = a[i1 + k] if i1 + k < i2 else None
                wb = b[j1 + k] if j1 + k < j2 else None
                if wb in GLOSSARY or pa in GLOSSARY:
                    term = wb if wb in GLOSSARY else pa
                    tot_terms += 1; tot_terms_bad += 1; per_term[term][0] += 1; per_term[term][1] += 1
                    confusions[(pa, wb)] += 1
                    if wb and j1 + k < j2:
                        disagreements.append({"lec": lec, "t": ww[j1 + k][1], "e": ww[j1 + k][2], "panopto": pa, "whisper": wb,
                                              "context": " ".join(b[max(0, j1 + k - 8): j1 + k])})
        overall_n += max(i2 - i1, j2 - j1)
print(f"overall word agreement Panopto vs Whisper: {overall_same / overall_n:.1%} of {overall_n:,} aligned words")
print(f"CS109 term occurrences: {tot_terms:,}; Panopto and Whisper disagree on {tot_terms_bad:,} ({tot_terms_bad / tot_terms:.1%})")
print("\nmost common disagreements on CS109 terms (Panopto -> Whisper):")
for (p, w), n in confusions.most_common(30):
    print(f"  {n:4d}  {str(p):18s} -> {w}")
print("\nterms with the most disagreement (min 20 uses):")
for term, (n, bad) in sorted(per_term.items(), key=lambda kv: -kv[1][1] / max(kv[1][0], 1)):
    if n >= 20:
        print(f"  {term:16s} {bad:4d}/{n:<5d} {bad / n:5.1%}")
json.dump({"overall_agreement": overall_same / overall_n, "terms": tot_terms, "term_disagreements": tot_terms_bad,
           "confusions": [[p, w, n] for (p, w), n in confusions.most_common(200)],
           "per_term": {t: v for t, v in per_term.items()}, "samples": disagreements},
          open(ROOT / "results/captions_raw.json", "w"))
