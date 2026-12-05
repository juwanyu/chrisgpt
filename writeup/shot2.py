import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
        pg = await b.new_page(viewport={"width": 1280, "height": 760}, device_scale_factor=2)
        await pg.goto("https://www.chrisgpt.fun", wait_until="networkidle"); await pg.wait_for_timeout(4000)
        await pg.get_by_role("button", name="PLAY").last.click()
        for t in (3000, 4000, 6000):
            await pg.wait_for_timeout(t); await pg.screenshot(path=f"writeup/figs/play_{t}.png")
        await pg.keyboard.type("regression"); await pg.keyboard.press("Enter"); await pg.wait_for_timeout(3500)
        await pg.screenshot(path="writeup/figs/result.png")
        await b.close()
asyncio.run(main())
