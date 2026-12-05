import sys, json, math; sys.path.insert(0, "scripts")
from build_daily import load_all, train
from model import BOS
lects = load_all(); words = [w for _, (m, W) in sorted(lects.items()) for w in W]
m = train(words, beta=4.0)
print("total words", m.total, "vocab", len(m.vocab))
def trace(hist, w):
    p = m.p_uni(w); print(f"\n== {' '.join(hist)} -> {w}\n unigram: c(w)={m.unigram.get(w,0)} N={m.total} P={p:.5f}")
    h = [BOS]*3 + hist
    for k in range(1, 4):
        ctx = tuple(h[-k:]); c = m.ctx_totals[k].get(ctx)
        if not c: print(" ctx", ctx, "unseen"); break
        T = m.types[k][ctx]; cw = m.counts[k][ctx][w]; t = 4*T
        pn = (cw + t*p)/(c+t)
        top = m.counts[k][ctx].most_common(4)
        print(f" k={k} ctx={' '.join(x for x in ctx if x!=BOS)!r} c(h)={c} T(h)={T} c(h,w)={cw} lam=c/(c+4T)={c/(c+t):.3f} P={pn:.4f} top={top}")
        p = pn
    print(" bits", -math.log2(p))
trace("the law of total".split(), "probability")
trace("one minus the probability of".split(), "complement")
trace("we're going to talk about the".split(), "variance")
trace("the probability of".split(), "the")
