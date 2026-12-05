import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome")
        pg = await b.new_page(viewport={"width": 1280, "height": 760}, device_scale_factor=2)
        await pg.goto("https://www.chrisgpt.fun", wait_until="networkidle"); await pg.wait_for_timeout(4000)
        await pg.screenshot(path="writeup/figs/home.png")
        btn = pg.get_by_text("PLAY", exact=False).first
        try:
            await btn.click(timeout=4000); await pg.wait_for_timeout(5000)
            await pg.screenshot(path="writeup/figs/round.png")
        except Exception as e: print("no play", e)
        await pg.goto("https://www.chrisgpt.fun/lab.html", wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.screenshot(path="writeup/figs/lab.png")
        await b.close()
asyncio.run(main())
