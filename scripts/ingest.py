"""Transcribe every catalogued lecture video that isn't transcribed yet (skips finished ones)."""
import subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from lectures import CATALOG, video_path, ROOT

todo = [lec for lec in CATALOG if not (ROOT / f"data/words/{lec}.json").exists() and video_path(lec)]
print("to transcribe:", todo, flush=True)
for lec in todo:
    wav = ROOT / f"data/audio/{lec}.wav"
    subprocess.run(["/Users/justinyu/bin/ffmpeg", "-v", "error", "-y", "-i", video_path(lec), "-vn", "-ac", "1", "-ar", "16000", str(wav)], check=True)
    out = subprocess.run(["uv", "run", "--python", "3.12", "--with", "mlx-whisper", "python", "scripts/transcribe.py", str(wav),
                          f"data/words/{lec}.json"], cwd=ROOT, capture_output=True, text=True)
    wav.unlink(missing_ok=True)
    print(lec, (out.stdout.strip().splitlines() or ["FAILED " + out.stderr[-300:]])[-1], flush=True)
print("ALL_DONE", flush=True)
