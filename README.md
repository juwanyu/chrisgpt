# ChrisGPT

A daily pixel game for Stanford CS109: a clip of Chris Gregg's lecture stops right before a word,
you guess the word, and ChrisGPT (a language model built from scratch on his lectures) guesses too.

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

## How it works (the probability)

| Piece | CS109 idea | Where |
| --- | --- | --- |
| Next-word probabilities from counts | MLE (L19), multinomial (L13) | `scripts/model.py` |
| Smoothing unseen phrases | Laplace / Beta prior (L14), Witten-Bell with β fit by MLE | `WittenBellModel` |
| Honest testing | 10-fold cross-validation by lecture chunk | `build_daily.py` |
| Model quality | bits per word / perplexity (L18) | `compare_models.py` |
| Round difficulty | bits of surprise of the real answer, −log₂ P | `build_daily.py` |
| Scoring partial credit | context boost P(w \| ctx) − P(w), needs lift ≥ 2 (independence, L2); −60 pts per bit (L18) | `web/js/scoring.js` |

Results on Lecture 3 (held-out text): unigram 7.69 bits/word, fixed-weight 4-gram 6.18,
**Witten-Bell 4-gram 6.02 (perplexity 65)**; cross-validated by lecture chunk: **6.97 bits/word**.

## Tests

```bash
node tests/scoring.test.mjs                                               # scoring rules on every round
uv run --python 3.12 --with playwright python tests/play_day.py           # plays all 7 rounds in Chrome
uv run --python 3.12 --with playwright python tests/sprite_check.py       # screenshots of every Chris pose
```

Transcription uses Whisper (a pretrained speech model) only to get word timestamps;
everything ChrisGPT predicts comes from the from-scratch model above.
