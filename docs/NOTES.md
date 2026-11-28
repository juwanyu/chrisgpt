# ChrisGPT: technical notebook

> **Source material, not the write-up.** The challenge rules give no credit if an LLM wrote the write-up,
> so this file is a lab notebook of methods, numbers, and derivations. The 3-page write-up should be
> written by Justin in his own words. Every number below comes from a file in `results/` or `web/`.

## 1. The idea (one paragraph to say in your own words)
Every chatbot is a next-word predictor trained on text. ChrisGPT is one you can see all the way inside:
a language model built from scratch with CS109 probability, trained only on Chris Gregg's CS109 lectures.
The game plays a lecture clip that stops right before a word; you and ChrisGPT both guess. Under the hood,
the same model is used as a scientific instrument: its "surprise" locates the moments where new concepts
are introduced, which powers a study tool for the final.

## 2. Data
- 23 lecture recordings (Lectures 3–14, 16–26; Panopto MP4s; Chris approved use).
- Speech-to-text with word timestamps: Whisper large-v3-turbo (pretrained, used ONLY to turn audio into
  timestamped words, like a microphone; disclosed). Pre-class chatter removed by detecting the first
  minute with ≥110 words/min.
- 277,418 training words (all lectures), vocabulary ≈ 6k words.
- Slide region and the close-up camera panel of each recording are detected automatically
  (`scripts/lectures.py`, `scripts/camera.py`; camera detector validated 21/21 on hand-labelled frames).

## 3. The model (derivations to reproduce in the write-up)
**3.1 MLE (L19).** For a context h (the previous ≤3 words), the maximum-likelihood estimate of the next
word is P̂(w | h) = c(h,w) / c(h). Derivation: maximize Π_w θ_w^{c(h,w)} subject to Σθ_w = 1
(Lagrange multiplier) ⇒ θ_w = c(h,w)/c(h). Problem: any unseen (h,w) gets probability 0 ⇒ infinite surprise.

**3.2 Bayesian smoothing from the Beta lecture (L14).** Put a prior on the next-word distribution θ_h:
the Dirichlet, i.e. the Beta generalized to many outcomes, centred on the shorter context's prediction
m(w) = P(w | h′):  θ_h ~ Dirichlet(α·m).
With multinomial counts (L13), the posterior is Dirichlet(α·m + c(h,·)), and the posterior predictive is

    P(w | h) = ( c(h,w) + α·P(w | h′) ) / ( c(h) + α )

exactly the Beta's "add pseudo-counts" rule (Laplace smoothing is the special case m = uniform, α = V).
Applying it recursively (4-gram → 3-gram → 2-gram → unigram) gives a hierarchical model.

**3.3 Choosing α by empirical Bayes.** The marginal likelihood (evidence) of the counts under the prior
is the Dirichlet-multinomial (the many-outcome Beta-Binomial):

    log p(c | α) = Σ_h [ lnΓ(α) − lnΓ(c(h)+α) + Σ_w ( lnΓ(c(h,w)+α m_w) − lnΓ(α m_w) ) ]

maximized per order by golden-section search (`DirichletModel.fit_evidence`). Fitted α ≈ 58, 56, 500.

**3.4 Witten-Bell = a Dirichlet whose strength depends on the context.** Set α(h) = β·T(h), where T(h) is
the number of *distinct* words ever seen after h. Intuition: a phrase followed by many different words
("the …") should lean on the shorter context; a phrase that is always followed by the same word
("law of total …") should trust its own counts. β fit by maximum likelihood on held-out text (β = 4).

**3.5 Evaluation: bits per word (L18).** Cross-entropy H = −(1/N) Σ log₂ P(w_i | h_i) on text the model never
saw; perplexity = 2^H ("as uncertain as choosing among 2^H equally likely words").

## 4. Results

### 4.1 Which smoothing wins? (`results/models.json`)
Train on 19 lectures, test on 4 held-out lectures (L05, L12, L18, L23). 95% CIs from 2,000 paired
bootstrap resamples of test sentences (L16).

| Model | bits/word | 95% CI | perplexity |
|---|---|---|---|
| Unigram + Laplace (L14) | 8.336 | [8.303, 8.368] | 323 |
| 4-gram, fixed mixture fit by EM | 6.437 | [6.380, 6.495] | 87 |
| 4-gram Dirichlet, empirical Bayes α | 6.572 | [6.510, 6.634] | 95 |
| 4-gram Dirichlet, held-out α | 6.523 | [6.462, 6.584] | 92 |
| **4-gram Witten-Bell (α = β·T(h))** | **6.294** | **[6.235, 6.350]** | **79** |

Witten-Bell beats every alternative in 100% of bootstrap resamples. Finding: a context-dependent prior
strength matters more than how a single α is chosen.

### 4.2 Scaling law (`results/scaling.json`)
Train on k ∈ {1,2,4,8,12,16,20} random lectures, test on 3 unseen lectures, 4 random repeats. Fit
L(N) = a·N^(−b) + c (closed-form least squares in log space for each c on a grid).

- **L(N) = 23.0 · N^(−0.23) + 4.92 bits/word**
- exponent b = 0.23 (95% CI 0.13–0.30); irreducible c = 4.92 bits/word (95% CI 3.4–5.4)
- predicted 6.56 bits at 10⁵ words, 5.89 at 10⁶, 5.49 at 10⁷
- Same functional form as the scaling laws reported for large language models.

### 4.3 Chris gets surprising when he teaches something new (`results/surprise.json`)
Leave-one-lecture-out surprise for every word. Key terms of a lecture = largest contributions to
KL(lecture ‖ rest of course). For each lecture, compare mean surprise in the 20 s after each key term's
first mention with the lecture mean; permutation test against random moments.

- Higher after new concepts in **22 of 23 lectures**; mean **+0.443 bits/word**
- Sign test across lectures: **p = 2.9 × 10⁻⁶**
- Individually significant (p < 0.05) e.g. Bayes (L03), Random Variables (L05), Inference (L11),
  Algorithm Analysis (L17), Information Theory (L18), RL (L25), Applications (L26).

### 4.4 Cross-validated quality of the game's model
10-fold cross-validation by lecture chunk (target never in training, 20 s buffer): 6.02 bits/word over
298k scored words with 23 lectures (was 6.97 with 1 lecture, 6.17 with 10).

## 5. Game design decisions (and the math behind them)
- **Difficulty** = bits of surprise of the true answer under ChrisGPT (−log₂ P), plus less context:
  EASY 0.3–2 bits & 7–9 s; MEDIUM 2–4 bits & 5–6.5 s; HARD 4–7 bits & 3–4 s, answer not among the 150
  most common words; IMPOSSIBLE 7–11 bits & ~2 s, rare word (not in top 400), ≥5 letters.
- **Fairness:** ChrisGPT only conditions on the words heard in the clip; it never saw that part of the lecture.
- **Game length:** 4 rounds (one each of Easy, Medium, Hard, Impossible); 10 seconds to type.
- **Scoring (base 0–100, then × level 1/2/3/5; best rule counts, same rules for ChrisGPT):**
  EXACT 100 · SAME WORD (another form, e.g. curves) 80 · CLOSE IN MEANING 5–70 · CLOSE NUMBER 0–60 ·
  FITS THE SENTENCE 25 · MISS 0.
- **Close in meaning** (`scripts/meaning.py`): distributional semantics by counting. For each word w and
  each context word c within ±3 positions, PMI(w,c) = log₂ P(w,c) / (P(w)P(c)), i.e. how much more they
  co-occur than if independent (L2); keep PPMI = max(PMI, 0), context probabilities raised to 0.75.
  Similarity = cosine of PPMI vectors. Points = 70·(1 − ln r / ln 201) for the r-th closest of 200 content
  words (#1 → 70, #11 → 38, #50 → 18). Example: "integral" for "curve" is #11 → 38 points; its shared
  context words are entire, nice, normal. Function words ("the", "we") never earn meaning points.
- **Close number:** 60·(1 − |log₁₀(guess/answer)|), so 800 for 200 earns 24.
- **Fits the sentence:** ChrisGPT ranks it top 10 AND lift P(w|clip)/P(w) ≥ 2 (independence, L2).
- **Checks** (`tests/scoring.test.mjs`, all 440 rounds): typing one generic word every round
  ("probability", "distribution", "x", …) averages ≤ 12.4 base points vs ChrisGPT's 45.8.

## 6. Human vs ChrisGPT study (collecting now)
Every guess is logged anonymously (round, tier, result, response time). Planned analyses:
1. Accuracy of humans vs ChrisGPT per tier, paired permutation test (L16), bootstrap CIs.
2. **Fano's inequality (L18):** from the human error rate P_e,
   H(W | clip) ≤ h(P_e) + P_e·log₂(|V| − 1), an upper bound on how many bits of uncertainty students
   have about Chris's next word — compare with ChrisGPT's measured cross-entropy.
3. Logistic regression from scratch (L20): P(human correct) = σ(θ·[1, model bits, context seconds, word rarity]),
   fit by gradient ascent; tests whether our difficulty tiers match human difficulty.

## 7. Impact
- **Study mode** for the Dec 9 final: for each of 23 lectures, 10 concept terms (ranked by lift: how much
  more Chris says the word in that lecture than in the whole course; generic words excluded), each a blank
  at a real moment Chris said it (retrieval practice / testing effect).
- **Randomized experiment on learning** (`analysis/recall_experiment.py`): each player practices a RANDOM 7
  of the 10 terms; the other 3 are held out. An end-of-session recall quiz (definition → term) covers 3
  practiced + 3 held-out terms. Because practice is randomly assigned, the within-player difference
  d_i = recall(practiced) − recall(held out) is a causal effect of practicing. Report: mean d with a
  bootstrap 95% CI and a sign-flip permutation p-value (L16). Definitions in `web/data/glossary.json`.
- **Accessibility check (honest negative result)** (`analysis/captions.py`): aligned Panopto's auto-captions
  with our Whisper transcript (sequence alignment) over 295,264 words: 90.4% word agreement; on 10,202 uses
  of CS109 terms they disagree only 2.2% of the time (worst: multinomial 12.5%, Poisson 12.3%, complement
  11.9%, Bayes 10.7%, PMF 9.8%). Captions are already mostly fine, so we did NOT build a caption corrector.
- **Surprise maps** (Lab page): where in each lecture ChrisGPT was most surprised = where concepts are
  introduced (§4.3), i.e. where to rewind.
- **AI literacy:** players see a next-word predictor from the inside. (A before/after multiple-choice question was tried and removed: it felt like a pop quiz and cluttered the start screen.)

## 8. Tools and honesty
- Model, smoothing, evaluation, statistics: plain Python written for this project. No ML libraries.
- Whisper: speech-to-text timestamps only. numpy: image statistics for cropping/camera detection.
- AI assistance (Claude) was used to write code and analysis scripts; to be disclosed in the write-up.
