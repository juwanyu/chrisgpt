"""Word meaning from Chris's own lectures, by counting (no ML libraries).

Distributional hypothesis: words used in the same contexts mean similar things.
For every word w and every context word c within +-WIN positions:
    PMI(w, c) = log2 P(w, c) / (P(w) P(c))      (> 0 iff w and c co-occur more than if independent, L2/L18)
    PPMI = max(PMI, 0),  with P(c) raised to 0.75 so rare contexts don't dominate.
Similarity of two words = cosine of their PPMI vectors.
"""
import json, math
from collections import Counter, defaultdict
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from model import norm

ROOT = Path(__file__).resolve().parent.parent
WIN, MIN_COUNT, N_CTX = 3, 4, 3000

# closed-class English words and spoken fillers: they can't be "close in meaning" to anything
FUNCTION = set("""a an the and or but if so because then than as of to in on at by for from with about into over under up
down out off through after before between during without within again also just only even still very really quite too
i me my mine you your yours he him his she her hers it its we us our ours they them their theirs this that these those
who whom whose which what when where why how there here all any some each every both either neither no not none
is am are was were be been being have has had having do does did doing done will would shall should can could may might
must ok okay oh um uh yeah yes right like actually basically kind sort thing things stuff gonna wanna gotta let let's
i'm you're we're they're it's that's there's here's what's i've we've you've they've i'll we'll you'll it'll don't
doesn't didn't isn't aren't wasn't weren't can't couldn't won't wouldn't shouldn't i'd you'd we'd
going go goes went get gets got getting say says said know think want see look looking well now just maybe sure
one two lot lots bit little much many more most other another same such own way""".split())


def corpus():
    toks = []
    for f in sorted((ROOT / "data/words").glob("L*.json")):
        toks += [t for t in (norm(w["w"]) for w in json.load(open(f))["words"]) if t]
        toks.append("</s>")
    return toks


class Meaning:
    def __init__(self, toks=None):
        toks = toks or corpus()
        self.toks = toks
        cnt = Counter(toks)
        self.vocab = [w for w, c in cnt.items() if c >= MIN_COUNT and w != "</s>"]
        ctx = [w for w, _ in cnt.most_common(N_CTX + 1) if w != "</s>"][:N_CTX]
        ci = {w: k for k, w in enumerate(ctx)}
        vs = set(self.vocab)
        co = defaultdict(Counter)
        for i, w in enumerate(toks):
            if w not in vs: continue
            for j in range(max(0, i - WIN), min(len(toks), i + WIN + 1)):
                if j != i and toks[j] in ci:
                    co[w][toks[j]] += 1
        tot = sum(sum(c.values()) for c in co.values())
        cpow = Counter()
        for c in co.values():
            for k, v in c.items(): cpow[k] += v
        z = sum(v ** 0.75 for v in cpow.values())
        pc = {k: v ** 0.75 / z for k, v in cpow.items()}
        self.vec = {}
        for w, c in co.items():
            n = sum(c.values()); pw = n / tot
            v = {k: math.log2((x / tot) / (pw * pc[k])) for k, x in c.items()}
            v = {k: x for k, x in v.items() if x > 0}
            norm2 = math.sqrt(sum(x * x for x in v.values())) or 1
            self.vec[w] = {k: x / norm2 for k, x in v.items()}

    def cos(self, a, b):
        va, vb = self.vec.get(a), self.vec.get(b)
        if not va or not vb: return 0.0
        if len(va) > len(vb): va, vb = vb, va
        return sum(x * vb.get(k, 0) for k, x in va.items())

    def similar(self, a, n=300):
        if a not in self.vec: return []
        s = sorted(((self.cos(a, w), w) for w in self.vec if w != a), reverse=True)[:n]
        return [(w, c) for c, w in s]

    def shared(self, a, b, n=3):
        """the context words that contribute most to cos(a, b), skipping function words"""
        va, vb = self.vec.get(a, {}), self.vec.get(b, {})
        both = sorted(((va[k] * vb[k], k) for k in va.keys() & vb.keys() if k not in FUNCTION and k not in (a, b)), reverse=True)
        return [k for _, k in both[:n]]

    def neighbours(self, a, n=200):
        """[(word, cosine, shared context words)] for the n content words closest in meaning to a"""
        out = []
        for w, c in self.similar(a, n * 3):
            if w in FUNCTION or c <= 0: continue
            out.append((w, round(c, 4), self.shared(a, w)))
            if len(out) >= n: break
        return out


if __name__ == "__main__":
    m = Meaning()
    for a in sys.argv[1:] or ["curve", "200", "variance", "probability"]:
        print(a, "->", ", ".join(f"{w} {c:.2f} ({'/'.join(sh)})" for w, c, sh in m.neighbours(a, 12)))
