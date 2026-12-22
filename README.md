# ChrisGPT

**Guess what your professor says next, judged by a language model built only from his lectures.**

🏆 **Runner-up, Stanford CS109 Probability Challenge (Fall 2026)**

A pixel game for Stanford CS109 (Probability for Computer Scientists). A clip of Chris Gregg's lecture stops right before a CS109 term, you type the word, and ChrisGPT, a from-scratch n-gram model trained only on his 23 lectures, scores how surprising the real word was.

**[▶ Play at chrisgpt.fun](https://www.chrisgpt.fun)** · **[Watch the video](https://youtu.be/BVPQBgRQL_A)** · **[Read the paper (PDF)](docs/ChrisGPT-paper.pdf)**

[![ChrisGPT video](docs/img/video.jpg)](https://youtu.be/BVPQBgRQL_A)

![The ChrisGPT start screen](docs/img/home.jpg)

## How a round works

The clip cuts right before the word. ChrisGPT locks in its guess, then you get 10 seconds to type yours. The reveal plays Chris saying the real word and shows ChrisGPT's top picks with probabilities.

![A reveal: I typed probability, Chris said independent](docs/img/reveal_scene.jpg)

![Result card: ChrisGPT's top pick, complement, was right at 13%](docs/img/fig1_reveal.jpg)

Your score is **closeness × surprise**. A word is worth `10 + 10 × bits` points, where bits = −log₂ P(word | clip), so words the model saw coming are cheap and words only someone in the lecture would get pay the most. Partial credit for near-misses uses pointwise mutual information over Chris's own transcripts.

## The data

| | |
| --- | --- |
| Lectures | 23 recordings (Lectures 3–14, 16–26), used with Chris's permission |
| Training text | **298,286 words**, transcribed with word-level timestamps |
| Vocabulary | 5,731 distinct words |
| Hidden words | 70 CS109 concepts (98-term glossary minus 28 everyday words), Whisper confidence ≥ 70% |
| Rounds built | 640 (186 in the main game, the rest in study mode) |
| Fairness | 10-fold cross-validation by lecture chunk: the model judging a round never trained on that part of the lecture |

Whisper turns each lecture into words with timestamps so every round can cut the video at the exact start of the hidden word. It's used only for that; every prediction comes from the model below.

## The model

Plain Python, no ML libraries. Every probability traces back to a count.

- **Counting (MLE):** the next word after a 3-word context is a multinomial, and its MLE is c(h, w) / c(h).
- **Smoothing (Dirichlet prior):** unseen phrases borrow from shorter contexts, which is the Beta update generalized to many words. Witten-Bell sets the prior's strength per context, with β fit by maximum likelihood.
- **Result:** **6.29 bits/word (perplexity 79)** on 4 held-out lectures, beating unigram, EM-mixture and empirical-Bayes Dirichlet models in every one of 2,000 bootstrap resamples.
- **Scaling:** error falls as a power law in training words, L(N) = 23.0 N^−0.23 + 4.92, the same shape as LLM scaling laws.

![ChrisGPT next to ChatGPT, Claude, Gemini and Llama: all next-word predictors](docs/img/lab_hero_crop.jpg)

## Coolest finding: surprise maps where the new ideas are

For each lecture I trained on the other 22 and scored every word. Surprise jumps in the 20 seconds after a lecture's key terms first appear, in **22 of 23 lectures** (sign test p = 2.9 × 10⁻⁶).

![Surprise map for Lecture 18, Information Theory](docs/img/lab_rewind_crop.jpg)

## Pixel Chris

A 24 × 36 pixel rig drawn entirely in code. He wears the median shirt color measured from that day's lecture camera, and the real camera's motion drives his gestures.

![The real Chris next to pixel Chris in the same outfit](docs/img/pairs.jpg)

![The Stanford settings the game rotates through](docs/img/scenes.jpg)

Lecture recordings are used with Chris Gregg's permission. Whisper is used only for word timestamps; every prediction comes from the from-scratch model.

## Run it

```bash
python3 server.py            # http://localhost:8109  (site + leaderboard API)
```

## Add lectures / make a new day

```bash
# 1. put the Panopto MP4 in ~/Downloads and add it to LECTURES in scripts/build_daily.py
# 2. transcribe with word timestamps (Apple GPU, ~4 min per lecture)
ffmpeg -i lecture.mp4 -vn -ac 1 -ar 16000 data/audio/L04.wav
uv run --python 3.12 --with mlx-whisper python scripts/transcribe.py data/audio/L04.wav data/words/L04.json
# 3. build a day (7 rounds, Easy -> Impossible)
python3 scripts/ingest.py && uv run --python 3.12 --with numpy --with pillow python scripts/lectures.py && uv run --python 3.12 --with numpy python scripts/build_games.py 30   # library of games for unlimited play
```

## Where each CS109 idea lives in the code

| Piece | CS109 idea | Where |
| --- | --- | --- |
| Next-word probabilities from counts | MLE (L19), multinomial (L13) | `scripts/model.py` |
| Smoothing unseen phrases | Laplace / Beta prior (L14), Witten-Bell with β fit by MLE | `WittenBellModel` |
| Honest testing | 10-fold cross-validation by lecture chunk | `build_daily.py` |
| Model quality | bits per word / perplexity (L18) | `compare_models.py` |
| Round difficulty | bits of surprise of the real answer, −log₂ P | `build_daily.py` |
| Scoring partial credit | context boost P(w \| ctx) − P(w), needs lift ≥ 2 (independence, L2); −60 pts per bit (L18) | `web/js/scoring.js` |


## Tests

```bash
node tests/scoring.test.mjs                                               # scoring rules on every round
uv run --python 3.12 --with playwright python tests/play_day.py           # plays all 7 rounds in Chrome
uv run --python 3.12 --with playwright python tests/sprite_check.py       # screenshots of every Chris pose
```

