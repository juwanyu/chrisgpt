"""Lecture catalog + automatic class-start and slide-crop detection (cached in data/lectures.json)."""
import json, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = "/Users/justinyu/bin/ffmpeg"
SRC = Path("/Users/justinyu/Desktop/109 videos ")
CATALOG = {
    "L03": ("9_28_2026", 3, "Bayes' Theorem", "Mon Sep 28"),
    "L04": ("9_30_2026", 4, "Counting & Combinatorics", "Wed Sep 30"),
    "L05": ("10_2_2026", 5, "Random Variables & Expectation", "Fri Oct 2"),
    "L06": ("10_5_2026", 6, "Moments", "Mon Oct 5"),
    "L07": ("10_7_2026", 7, "Poisson", "Wed Oct 7"),
    "L08": ("10_9_2026", 8, "Continuous Random Variables", "Fri Oct 9"),
    "L09": ("10_12_2026", 9, "Normal Distribution", "Mon Oct 12"),
    "L10": ("10_14_2026", 10, "Probabilistic Models", "Wed Oct 14"),
    "L11": ("10_16_2026", 11, "Inference", "Fri Oct 16"),
    "L12": ("10_19_2026", 12, "General Inference", "Mon Oct 19"),
    "L13": ("10_21_2026", 13, "Multinomial", "Wed Oct 21"),
    "L14": ("10_23_2026", 14, "Beta", "Fri Oct 23"),
    "L15": ("10_26_2026", 15, "Central Limit Theorem", "Mon Oct 26"),
    "L16": ("10_28_2026", 16, "Bootstrapping & P-Values", "Wed Oct 28"),
    "L17": ("10_30_2026", 17, "Algorithm Analysis", "Fri Oct 30"),
    "L18": ("11_2_2026", 18, "Information Theory", "Mon Nov 2"),
    "L19": ("11_4_2026", 19, "Maximum Likelihood", "Wed Nov 4"),
    "L20": ("11_6_2026", 20, "Logistic Regression", "Fri Nov 6"),
    "L21": ("11_9_2026", 21, "Logistic Regression 2", "Mon Nov 9"),
    "L22": ("11_11_2026", 22, "Comparing Classifiers", "Wed Nov 11"),
    "L23": ("11_13_2026", 23, "Deep Learning", "Fri Nov 13"),
    "L24": ("11_16_2026", 24, "Diffusion", "Mon Nov 16"),
    "L25": ("11_18_2026", 25, "Reinforcement Learning", "Wed Nov 18"),
    "L26": ("11_20_2026", 26, "Applications", "Fri Nov 20"),
}
CACHE = ROOT / "data/lectures.json"


def video_path(lec):
    key = CATALOG[lec][0]
    for d in (SRC, Path("/Users/justinyu/Downloads")):
        if d.exists():
            for f in d.iterdir():
                if f"on {key} " in f.name and f.suffix == ".mp4":
                    return str(f)
    return None


def class_start(words):
    """First moment with a full minute of steady lecturing (>=110 words/min), after 45 s."""
    ws = [w for w in words if w["s"] >= 45]
    j = 0
    for i, w in enumerate(ws):
        while ws[j]["s"] < w["s"] - 0:
            break
        k = i
        while k < len(ws) and ws[k]["s"] < w["s"] + 60:
            k += 1
        if k - i >= 110:
            return max(45.0, w["s"] - 0.5)
    return 120.0


def detect_crop(video, duration):
    """Bounding box of the main (bright) slide in the left part of the screen recording."""
    import numpy as np
    from PIL import Image
    boxes = []
    for frac in (0.3, 0.5, 0.7):
        out = subprocess.run([FFMPEG, "-v", "error", "-ss", str(duration * frac), "-i", video, "-frames:v", "1",
                              "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
        img = np.frombuffer(out, dtype=np.uint8).reshape(960, 1920)
        bright = img[:, : int(1920 * 0.68)] > 247
        rows = np.where(bright.mean(axis=1) > 0.45)[0]
        cols = np.where(bright.mean(axis=0) > 0.45)[0]
        if len(rows) > 100 and len(cols) > 200:
            boxes.append((cols.min(), rows.min(), cols.max(), rows.max()))
    if not boxes:
        return "1050:615:150:218"
    x0, y0, x1, y1 = (int(np.median([b[k] for b in boxes])) for k in range(4))
    # the browser's address/bookmark bars are white too, so trust the width and the slide's
    # bottom edge, and take a 16:9 box (Google Slides) up from the bottom
    w = (x1 - x0) // 2 * 2
    h = min(y1 - y0, round(w * 9 / 16) + 18) // 2 * 2
    y0 = y1 - h
    return f"{w}:{h}:{x0}:{y0}"


def build(lecs=None):
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    for lec in lecs or CATALOG:
        wf = ROOT / f"data/words/{lec}.json"
        if not wf.exists():
            continue
        if lec in cache and cache[lec].get("video") and Path(cache[lec]["video"]).exists():
            continue
        video = video_path(lec)
        if not video:
            continue
        words = json.loads(wf.read_text())["words"]
        dur = float(subprocess.run(["/Users/justinyu/bin/ffprobe", "-v", "error", "-show_entries", "format=duration",
                                    "-of", "csv=p=0", video], capture_output=True, text=True).stdout)
        _, num, title, date = CATALOG[lec]
        cache[lec] = {"num": num, "title": title, "date": date, "video": video,
                      "start": round(class_start(words), 2), "crop": detect_crop(video, dur)}
        print(lec, cache[lec]["start"], cache[lec]["crop"])
    CACHE.write_text(json.dumps(cache, indent=1))
    return cache


if __name__ == "__main__":
    build(sys.argv[1:] or None)
