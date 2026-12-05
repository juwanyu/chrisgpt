import asyncio
from playwright.async_api import async_playwright
B = "http://localhost:8109"
async def wait_input(pg):
    for _ in range(60):
        if await pg.evaluate("(() => { const i=document.querySelector('input:not([type=hidden])'); return !!i && !i.disabled && i.offsetParent!==null; })()"): return True
        await pg.wait_for_timeout(500)
    return False
async def play_round(pg, guess, shot=None):
    await pg.get_by_text("Your turn").first.wait_for(timeout=60000); await pg.wait_for_timeout(300)
    await pg.keyboard.type(guess); await pg.keyboard.press("Enter")
    await pg.locator("#next-btn").wait_for(state="visible", timeout=30000); await pg.wait_for_timeout(1500)
    if shot: await pg.screenshot(path=shot)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
        pg = await b.new_page(viewport={"width": 1280, "height": 1000}, device_scale_factor=2)
        # full play game -> end screen
        await pg.goto(B, wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.click("#start-btn")
        for i, g in enumerate(["probability", "variance", "distribution", "expectation"]):
            await play_round(pg, g, f"writeup/figs/web_result{i}.png")
            await pg.click("#next-btn"); await pg.wait_for_timeout(2500)
        await pg.wait_for_timeout(3000); await pg.screenshot(path="writeup/figs/web_end.png", full_page=True)
        # study mode
        await pg.goto(B + "/?study=", wait_until="networkidle"); await pg.wait_for_timeout(2500)
        await pg.screenshot(path="writeup/figs/web_picker.png")
        await pg.goto(B + "/?study=L14", wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.click("#start-btn"); await pg.get_by_text("Your turn").first.wait_for(timeout=60000); await pg.wait_for_timeout(400)
        await pg.screenshot(path="writeup/figs/web_study.png")
        for i in range(12):
            if await pg.evaluate("!document.getElementById('recall').classList.contains('hidden')"): break
            try: await play_round(pg, "beta")
            except Exception: break
            try: await pg.click("#next-btn", timeout=3000)
            except Exception: pass
            await pg.wait_for_timeout(2500)
        await pg.screenshot(path="writeup/figs/web_recall.png")
        await pg.goto(B + "/lab.html", wait_until="networkidle"); await pg.wait_for_timeout(2500)
        await pg.screenshot(path="writeup/figs/web_lab.png", full_page=True)
        await b.close()
asyncio.run(main())
