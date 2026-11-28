"""ChrisGPT language model, built only from CS109 ideas.

An interpolated n-gram model:
    P(w | h) = sum_k  lambda_k * P_k(w | last k-1 words of h)

* Each P_k is a maximum-likelihood estimate (L19): count(h_k, w) / count(h_k).
  When the context h_k was never seen, that order contributes nothing and its
  weight is handed to the remaining orders.
* The unigram uses add-alpha (Laplace, L14) smoothing over the vocabulary plus one
  <unk> slot, so no word ever gets probability 0.
* The mixing weights lambda are fit by maximum likelihood on held-out data using
  EM (each held-out word is "explained" by one hidden order; L12/L19).
* Quality is reported as cross-entropy in bits per word and perplexity (L18).

Second smoothing method, WittenBellModel (the one the game uses): instead of fixed
weights, trust a context in proportion to the evidence for it.
    P_k(w | h) = ( c(h, w) + beta * T(h) * P_{k-1}(w | shorter h) ) / ( c(h) + beta * T(h) )
where c(h) is how often context h was seen and T(h) how many DIFFERENT words followed it.
T(h)/(c(h)+T(h)) estimates "the chance the next word is something new after h", the same
idea as Laplace smoothing but learned from data. beta is fit by maximum likelihood on
held-out lectures.
"""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict

BOS, EOS, UNK = "<s>", "</s>", "<unk>"
_TOKEN_RE = re.compile(r"[a-z0-9]+(?:'[a-z]+)?")


def norm(word: str) -> str:
    """Normalize a spoken/typed word the same way for training and for guesses."""
    m = _TOKEN_RE.findall(word.lower().replace("’", "'"))
    return m[0] if m else ""


def sentences_from_words(words: list[dict]) -> list[list[str]]:
    """Split Whisper words into sentences on terminal punctuation."""
    sents, cur = [], []
    for w in words:
        t = norm(w["w"])
        if t:
            cur.append(t)
        if re.search(r"[.?!]$", w["w"]) and cur:
            sents.append(cur)
            cur = []
    if cur:
        sents.append(cur)
    return sents


class NGramModel:
    def __init__(self, order: int = 4, alpha: float = 0.1):
        self.order = order
        self.alpha = alpha
        self.counts: list[dict[tuple, Counter]] = []
        self.ctx_totals: list[dict[tuple, int]] = []
        self.unigram: Counter = Counter()
        self.total = 0
        self.vocab: list[str] = []
        self.lambdas = [1.0 / order] * order

    # ---------- training: MLE counts ----------
    def fit_counts(self, sents: list[list[str]]):
        self.counts = [defaultdict(Counter) for _ in range(self.order)]
        self.unigram = Counter()  # reset: fit_counts may be called again on more data
        for s in sents:
            toks = [BOS] * (self.order - 1) + s + [EOS]
            for i in range(self.order - 1, len(toks)):
                w = toks[i]
                for k in range(1, self.order):  # k = context length
                    self.counts[k][tuple(toks[i - k:i])][w] += 1
                self.unigram[w] += 1
        self.ctx_totals = [{h: sum(c.values()) for h, c in self.counts[k].items()} if k else {}
                           for k in range(self.order)]
        self.total = sum(self.unigram.values())
        self.vocab = sorted(self.unigram)
        return self

    # ---------- component distributions ----------
    def p_uni(self, w: str) -> float:
        V = len(self.vocab) + 1  # +1 slot for <unk>
        return (self.unigram.get(w, 0) + self.alpha) / (self.total + self.alpha * V)

    def components(self, hist: list[str], w: str) -> list[float | None]:
        """P_k(w | h) for k = 0..order-1 (None when context unseen)."""
        out: list[float | None] = [self.p_uni(w)]
        h = [BOS] * (self.order - 1) + hist
        for k in range(1, self.order):
            ctx = tuple(h[-k:])
            tot = self.ctx_totals[k].get(ctx)
            out.append(self.counts[k][ctx][w] / tot if tot else None)
        return out

    def prob(self, hist: list[str], w: str) -> float:
        comps = self.components(hist, w)
        live = [(lam, p) for lam, p in zip(self.lambdas, comps) if p is not None]
        z = sum(lam for lam, _ in live)
        return sum(lam * p for lam, p in live) / z

    def distribution(self, hist: list[str]) -> dict[str, float]:
        """Full predictive distribution over the vocabulary (+ <unk> mass)."""
        d = {w: self.prob(hist, w) for w in self.vocab if w != BOS}
        d[UNK] = self.prob(hist, UNK)  # probability of any single unseen word
        return d

    # ---------- fitting the mixing weights with EM ----------
    def fit_lambdas(self, held: list[list[str]], iters: int = 30):
        events = []
        for s in held:
            toks = s + [EOS]
            for i, w in enumerate(toks):
                events.append(self.components(s[:i], w))
        for _ in range(iters):
            resp = [0.0] * self.order
            for comps in events:
                live = [(k, self.lambdas[k] * p) for k, p in enumerate(comps) if p is not None]
                z = sum(v for _, v in live)
                for k, v in live:  # E-step: posterior that order k generated this word
                    resp[k] += v / z
            tot = sum(resp)
            self.lambdas = [r / tot for r in resp]
        return self

    # ---------- evaluation ----------
    def bits_per_word(self, sents: list[list[str]]) -> float:
        ll, n = 0.0, 0
        for s in sents:
            toks = s + [EOS]
            for i, w in enumerate(toks):
                ll += math.log2(self.prob(s[:i], w))
                n += 1
        return -ll / n


class WittenBellModel(NGramModel):
    def __init__(self, order: int = 4, alpha: float = 0.1, beta: float = 1.0):
        super().__init__(order, alpha)
        self.beta = beta

    def fit_counts(self, sents):
        super().fit_counts(sents)
        self.types = [{h: len(c) for h, c in self.counts[k].items()} if k else {}
                      for k in range(self.order)]
        return self

    def prob(self, hist, w):
        p = self.p_uni(w)
        h = [BOS] * (self.order - 1) + hist
        for k in range(1, self.order):
            ctx = tuple(h[-k:])
            c = self.ctx_totals[k].get(ctx)
            if not c:
                break  # longer contexts can't have been seen either
            t = self.beta * self.types[k][ctx]
            p = (self.counts[k][ctx][w] + t * p) / (c + t)
        return p

    def fit_lambdas(self, held, iters: int = 0):
        """Pick beta by maximum likelihood on held-out text (grid search)."""
        best = None
        for beta in [0.1, 0.2, 0.35, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 7.0, 10.0]:
            self.beta = beta
            bpw = self.bits_per_word(held)
            if best is None or bpw < best[0]:
                best = (bpw, beta)
        self.beta = best[1]
        return self



def explain(m: "WittenBellModel", hist: list[str], w: str) -> list[dict]:
    """Show the work: the counts behind P(w | hist) at each context length (longest first)."""
    h = [BOS] * (m.order - 1) + hist
    rows = []
    for k in range(m.order - 1, 0, -1):
        ctx = tuple(h[-k:])
        c = m.ctx_totals[k].get(ctx, 0)
        rows.append({
            "context": [t for t in ctx if t != BOS],
            "seen": c,
            "followers": m.types[k].get(ctx, 0) if c else 0,
            "hits": m.counts[k][ctx][w] if c else 0,
            "top": [x for x, _ in m.counts[k][ctx].most_common(3)] if c else [],
        })
    rows.append({"context": [], "seen": m.total, "followers": len(m.vocab),
                 "hits": m.unigram.get(w, 0), "top": [x for x, _ in m.unigram.most_common(3)]})
    return rows


class DirichletModel(NGramModel):
    """Hierarchical Dirichlet language model, derived from the Beta distribution (CS109 L14).

    For each context h, put a Dirichlet prior on the next-word distribution theta_h, centred on the
    next-shorter context's prediction m = P_{k-1}(. | h'):   theta_h ~ Dirichlet(alpha_k * m).
    The Dirichlet is the Beta generalized to many outcomes, so the posterior predictive works exactly
    like the Beta's "add pseudo-counts" rule:

        P_k(w | h) = ( c(h, w) + alpha_k * P_{k-1}(w | h') ) / ( c(h) + alpha_k )

    The strengths alpha_k are chosen by EMPIRICAL BAYES: maximize the marginal likelihood of the
    observed counts (the Dirichlet-multinomial / Polya evidence, the many-outcome Beta-Binomial):

        log p(counts | alpha) = sum_h [ lnG(alpha) - lnG(c(h) + alpha)
                                        + sum_w ( lnG(c(h,w) + alpha m_w) - lnG(alpha m_w) ) ]
    """

    def __init__(self, order: int = 4, alpha: float = 0.1):
        super().__init__(order, alpha)
        self.alphas = [None] + [3.0] * (order - 1)

    def prob(self, hist, w):
        p = self.p_uni(w)
        h = [BOS] * (self.order - 1) + hist
        for k in range(1, self.order):
            ctx = tuple(h[-k:])
            c = self.ctx_totals[k].get(ctx)
            if not c:
                break
            a = self.alphas[k]
            p = (self.counts[k][ctx][w] + a * p) / (c + a)
        return p

    def log_evidence(self, k: int, alpha: float) -> float:
        """Polya / Dirichlet-multinomial log marginal likelihood of all order-k counts."""
        lg = math.lgamma
        total = 0.0
        saved = self.alphas[k]
        for ctx, cnt in self.counts[k].items():
            c = self.ctx_totals[k][ctx]
            total += lg(alpha) - lg(c + alpha)
            shorter = list(ctx[1:])
            for w, n in cnt.items():
                m = self._lower(shorter, w, k)  # base measure: the shorter context's prediction
                am = alpha * m
                total += lg(n + am) - lg(am)
        self.alphas[k] = saved
        return total

    def _lower(self, shorter_ctx, w, k):
        """P_{k-1}(w | shorter context), using the current alphas for orders < k."""
        p = self.p_uni(w)
        h = [BOS] * (self.order - 1) + [t for t in shorter_ctx if t != BOS]
        h = (list(shorter_ctx) if len(shorter_ctx) == k - 1 else h)
        for j in range(1, k):
            ctx = tuple(h[-j:]) if j <= len(h) else None
            c = self.ctx_totals[j].get(ctx) if ctx else None
            if not c:
                break
            p = (self.counts[j][ctx][w] + self.alphas[j] * p) / (c + self.alphas[j])
        return p

    def fit_evidence(self):
        """Empirical Bayes: golden-section search on log(alpha_k), lowest order first."""
        for k in range(1, self.order):
            lo, hi = math.log(0.05), math.log(500.0)
            g = (math.sqrt(5) - 1) / 2
            f = lambda la: -self.log_evidence(k, math.exp(la))
            x1, x2 = hi - g * (hi - lo), lo + g * (hi - lo)
            f1, f2 = f(x1), f(x2)
            for _ in range(28):
                if f1 < f2:
                    hi, x2, f2 = x2, x1, f1
                    x1 = hi - g * (hi - lo); f1 = f(x1)
                else:
                    lo, x1, f1 = x1, x2, f2
                    x2 = lo + g * (hi - lo); f2 = f(x2)
            self.alphas[k] = math.exp((lo + hi) / 2)
        return self
