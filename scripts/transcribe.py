"""Transcribe a lecture WAV with word-level timestamps (mlx-whisper, runs on Apple GPU)."""
import json, sys, time
import mlx_whisper

wav, out = sys.argv[1], sys.argv[2]
t0 = time.time()
r = mlx_whisper.transcribe(
    wav,
    path_or_hf_repo="mlx-community/whisper-large-v3-turbo",
    word_timestamps=True,
    language="en",
    condition_on_previous_text=False,
    initial_prompt="Stanford CS109 Probability for Computer Scientists lecture by Chris Gregg. Bayes theorem, conditional probability, Bernoulli, Poisson.",
)
words = [{"w": w["word"].strip(), "s": round(w["start"], 3), "e": round(w["end"], 3), "p": round(w.get("probability", 0), 3)}
         for seg in r["segments"] for w in seg.get("words", [])]
json.dump({"text": r["text"], "words": words}, open(out, "w"))
print(f"{len(words)} words in {time.time()-t0:.0f}s -> {out}")
