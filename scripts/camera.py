"""Is the right-hand Panopto panel showing a close-up of Chris (vs. a slide copy or the wide hall shot)?"""
import subprocess
import numpy as np

FFMPEG = "/Users/justinyu/bin/ffmpeg"
PANEL = "640:360:1280:300"  # w:h:x:y of the camera panel in the 1920x960 recording


def panel_frame(video, t):
    raw = subprocess.run([FFMPEG, "-v", "error", "-ss", f"{t:.2f}", "-i", video, "-frames:v", "1",
                          "-vf", f"crop={PANEL},scale=160:90", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.uint8).reshape(90, 160, 3).astype(float)


def features(img):
    g = img.mean(axis=2)
    top, bot = g[:30], g[60:]
    white = (g > 235).mean()
    sat = (img.max(axis=2) - img.min(axis=2)).mean()
    return {"mean": g.mean(), "white": white, "top": top.mean(), "top_std": top.std(),
            "bot": bot.mean(), "sat": sat, "center_std": g[20:80, 50:110].std()}


def is_closeup(f):
    # close-up: grey whiteboard wall behind him (light, low saturation, not paper-white),
    # with a person in the middle; wide shot has dark seats along the bottom
    # (validated on 21 hand-labeled frames from 7 lectures: 21/21)
    return f["white"] < 0.05 and f["top_std"] < 35 and 130 < f["top"] < 175 and f["sat"] < 25


def outfit(video, duration, samples=24):
    """Chris's shirt color (and whether it's plaid) from close-up camera frames of one lecture."""
    pix, texture = [], []
    for k in range(samples):
        t = duration * (0.08 + 0.84 * k / (samples - 1))
        img = panel_frame(video, t)
        if not is_closeup(features(img)):
            continue
        wall = np.median(img[:20, :30].reshape(-1, 3), axis=0)  # whiteboard/wall color, top-left
        box = img[45:70, 55:105].reshape(-1, 3)               # torso region (160x90 frame)
        far = np.abs(box - wall).sum(axis=1) > 45              # not wall
        dark = box.mean(axis=1) < 28                           # not deep shadow
        keep = box[far & ~dark]
        if len(keep) > 80:
            pix.append(np.median(keep, axis=0))
            texture.append(np.abs(np.diff(img[45:70, 55:105].mean(axis=2), axis=1)).mean())
    if not pix:
        return None
    rgb = np.median(np.array(pix), axis=0)
    plaid = float(np.median(texture)) > 9.0
    return {"shirt": "#%02x%02x%02x" % tuple(int(v) for v in rgb), "pattern": "plaid" if plaid else "solid",
            "texture": round(float(np.median(texture)), 2), "frames": len(pix)}
