"""Screenshot the Lab page at desktop and phone widths; switch lectures in the explorer."""
import time
from playwright.sync_api import sync_playwright
OUT = "/Users/justinyu/chrisgpt/data/shots"
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True)
    errs = []
    for w, h, tag in ((1440, 900, "desktop"), (390, 844, "phone")):
        pg = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=1)
        pg.on("console", lambda m: errs.append(f"{tag} {m.type}: {m.text}") if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(f"{tag} PAGEERROR {e}"))
        pg.goto("http://localhost:8109/lab.html", wait_until="networkidle"); time.sleep(1.2)
        pg.screenshot(path=f"{OUT}/lab_{tag}.png", full_page=True)
        if tag == "desktop":
            pg.click('#lec-picker button[data-id="L03"]'); time.sleep(0.6)
            pg.locator("#map").screenshot(path=f"{OUT}/lab_map_L03.png")
            box = pg.locator("#map-chart svg").bounding_box()
            pg.mouse.move(box["x"] + box["width"] * 0.4, box["y"] + box["height"] * 0.6); time.sleep(0.3)
            pg.locator("#map").screenshot(path=f"{OUT}/lab_map_hover.png")
            for sec in ("model", "compare", "scaling", "concepts"):
                pg.locator(f"#{sec}").screenshot(path=f"{OUT}/lab_sec_{sec}.png")
    print("\n".join(errs) or "no errors")
    b.close()
