"""Sprite atlas for the boot screen: ~60 lecture slides + ~20 close-ups of Chris, 192x108 tiles.

usage: python scripts/build_atlas.py  ->  web/media/boot-atlas.jpg + web/media/boot-atlas.json
"""
import json, subprocess, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
from camera import FFMPEG, PANEL, features, is_closeup

ROOT = Path(__file__).resolve().parent.parent
TW, TH, COLS = 192, 108, 10


def grab(video, t, crop):
    raw = subprocess.run([FFMPEG, "-v", "error", "-ss", f"{t:.2f}", "-i", video, "-frames:v", "1",
                          "-vf", f"crop={crop},scale={TW}:{TH}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(TH, TW, 3)


def duration(video):
    out = subprocess.run([FFMPEG.replace("ffmpeg", "ffprobe"), "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", video], capture_output=True, text=True).stdout
    return float(out.strip())


def main():
    lects = json.load(open(ROOT / "data/lectures.json"))
    slides, chris = [], []
    for lid, m in sorted(lects.items()):
        if not Path(m["video"]).exists():
            continue
        dur = duration(m["video"])
        got = 0
        for f in (0.12, 0.3, 0.48, 0.66, 0.84):
            if got >= 3: break
            img = grab(m["video"], m["start"] + (dur - m["start"]) * f, m["crop"])
            g = img.mean(axis=2)
            if g.std() < 18:  # blank / all-white slide
                continue
            slides.append((lid, img)); got += 1
        for f in (0.2, 0.4, 0.6, 0.8, 0.5, 0.3, 0.7):
            img = grab(m["video"], m["start"] + (dur - m["start"]) * f, PANEL)
            small = img[::1, ::1].astype(float)
            # camera.features expects a 160x90 frame; features are scale-free means, so 192x108 works
            if is_closeup(features(small)):
                chris.append((lid, img)); break
        print(lid, len(slides), len(chris), flush=True)
    tiles = slides[:60] + chris[:20]
    rows = (len(tiles) + COLS - 1) // COLS
    atlas = np.zeros((rows * TH, COLS * TW, 3), dtype=np.uint8)
    meta = []
    for k, (lid, img) in enumerate(tiles):
        r, c = divmod(k, COLS)
        atlas[r * TH:(r + 1) * TH, c * TW:(c + 1) * TW] = img
        meta.append({"lec": lid, "chris": k >= len(slides[:60])})
    out = ROOT / "web/media/boot-atlas.jpg"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{COLS * TW}x{rows * TH}",
                    "-i", "-", "-q:v", "5", str(out)], input=atlas.tobytes(), check=True)
    json.dump({"tw": TW, "th": TH, "cols": COLS, "tiles": meta}, open(ROOT / "web/media/boot-atlas.json", "w"))
    print(len(slides), "slides,", len(chris), "chris ->", out, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
