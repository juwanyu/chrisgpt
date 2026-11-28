"""Visual checks for pixel Chris: outfits, rare 'special' moments, and long talk sequences.

run: uv run --python 3.12 --with playwright --with pillow python tests/sprite_check.py
"""
import time
from playwright.sync_api import sync_playwright
from PIL import Image

OUT = "/Users/justinyu/chrisgpt/data/shots"
OUTFITS = [
    ("pink", "{shirt:'#c9868f', pattern:'solid', pants:'#2f3e5c'}"),
    ("navy_polo", "{shirt:'#2c3550', pattern:'polo', pants:'#4a4a52'}"),
    ("blue_plaid", "{shirt:'#4a5f8f', pattern:'plaid', pants:'#2f3e5c'}"),
    ("light_blue", "{shirt:'#a9b8d6', pattern:'solid', pants:'#2f3e5c'}"),
    ("white", "{shirt:'#d8dde6', pattern:'solid', pants:'#3a3f4a'}"),
]
OUTFIT_POSES = [("explain", "__scene._beat('explain');", 1.0), ("thumbs", "__scene._beat('thumbs');", 0.6)]
SPECIALS = [("spin", 0.45), ("hop", 0.3), ("glasses", 1.2), ("trip", 0.25), ("wave", 0.7), ("you", 0.7),
            ("watch", 0.6), ("peek", 3.2)]
LOCAL = ["quad", "claw", "gates", "hewlett", "dish", "memchu", "night"]


def sheet(paths, cols, scale, name):
    ims = [Image.open(p) for p in paths]
    w, h = int(ims[0].width * scale), int(ims[0].height * scale)
    out = Image.new("RGB", (w * cols, h * ((len(ims) + cols - 1) // cols)), "#111")
    for i, im in enumerate(ims):
        out.paste(im.resize((w, h)), ((i % cols) * w, (i // cols) * h))
    out.save(f"{OUT}/{name}")
    return f"{OUT}/{name}"


with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True)
    pg = b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=2)
    logs = []
    pg.on("console", lambda m: logs.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    pg.on("pageerror", lambda e: logs.append(f"PAGEERROR: {e}"))
    pg.goto("http://localhost:8109/", wait_until="networkidle")
    time.sleep(0.5)
    pg.evaluate("""(() => { for (const id of ['start-card', 'boot']) { const e = document.getElementById(id); if (e) e.style.display = 'none'; }
                           const c = document.getElementById('cam-wrap'); if (c) c.classList.add('hidden'); })()""")
    time.sleep(0.3)
    stage = pg.locator("#stage").bounding_box()
    k = stage["width"] / 384
    full = {"x": stage["x"], "y": stage["y"], "width": stage["width"], "height": stage["height"]}

    def close_clip():
        cx = pg.evaluate("window.__scene.state.chrisX")
        return {"x": stage["x"] + max(0, cx - 26) * k, "y": stage["y"] + 30 * k, "width": 110 * k, "height": 125 * k}

    def reset(loc, extra=""):
        pg.evaluate(f"""(() => {{ const s = window.__scene.state; __scene.setLocation('{loc}');
            s.mood = 'talk'; s.prevMood = 'talk'; s.special = null; s.low = {{type:'stand', t:0, dur:9999}};
            s.viewQueue = []; s.view = 'front'; s.facing = 1; s.chrisX = 96; s.recent = []; s.lastSpecialT = 1e9; {extra} }})()""")

    # ---- outfits: 5 outfits x 2 poses, close-ups
    paths = []
    for name, o in OUTFITS:
        for pose, js, wait in OUTFIT_POSES:
            reset("quad", f"__scene.setOutfit({o}); s.head = {{type:'aud', t:0, dur:9999}}; {js}")
            time.sleep(wait)
            f = f"{OUT}/outfit_{name}_{pose}.png"; pg.screenshot(path=f, clip=close_clip()); paths.append(f)
    outfit_sheet = sheet(paths, 4, 0.5, "sheet_outfits.png")

    # ---- specials (generic + one per location), close-ups mid-moment
    pg.evaluate("__scene.setOutfit({shirt:'#c9868f', pattern:'solid'})")
    paths = []
    for name, wait in SPECIALS:
        reset("hewlett", f"__scene._beat('{name}');"); time.sleep(wait)
        f = f"{OUT}/special_{name}.png"; pg.screenshot(path=f, clip=close_clip() if name != "peek" else full); paths.append(f)
    for loc in LOCAL:
        reset(loc, "__scene._beat('local');"); time.sleep(1.1)
        f = f"{OUT}/special_local_{loc}.png"; pg.screenshot(path=f, clip=full); paths.append(f)
    special_sheet = sheet(paths, 5, 0.4, "sheet_specials.png")

    # ---- natural talk: 20 frames over ~40 s in two locations; log the layer combos
    seqs = {}
    for loc, outfit in (("hewlett", "{shirt:'#4a5f8f', pattern:'plaid'}"), ("dish", "{shirt:'#2c3550', pattern:'polo', pants:'#4a4a52'}")):
        pg.evaluate(f"""(() => {{ const s = window.__scene.state; __scene.setLocation('{loc}'); __scene.setOutfit({outfit});
            s.mood = 'idle'; s.prevMood = 'idle'; s.lastSpecialT = -9999; s.specialLast = {{}}; }})()""")
        time.sleep(0.2)
        pg.evaluate("window.__scene.state.mood = 'talk'")
        combos, frames = [], []
        for i in range(80):
            time.sleep(0.5)
            combos.append(pg.evaluate("""(() => { const s = window.__scene.state;
                return s.special ? 'SPECIAL:' + s.special.type : [s.low && s.low.type, s.beat && s.beat.type, s.head && s.head.type].join('/'); })()"""))
            if i % 4 == 0:
                f = f"{OUT}/talk_{loc}_{i // 4:02d}.png"; pg.screenshot(path=f, clip=full); frames.append(f)
        seqs[loc] = (sheet(frames, 5, 0.25, f"sheet_talk_{loc}.png"), combos)

    print("outfits:", outfit_sheet)
    print("specials:", special_sheet)
    for loc, (path, combos) in seqs.items():
        dedup = [c for i, c in enumerate(combos) if i == 0 or c != combos[i - 1]]
        uppers = {c.split('/')[1] for c in combos if '/' in c}
        print(f"talk {loc}: {path}\n  {len(set(combos))} distinct combos, {len(uppers)} upper beats, "
              f"specials: {[c for c in dedup if c.startswith('SPECIAL')]}\n  sequence: {dedup[:24]}")
    print("\n".join(logs) or "no console errors")
    b.close()
