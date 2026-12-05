import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
        pg = await b.new_page(viewport={"width": 1280, "height": 1100}, device_scale_factor=2)
        await pg.goto("https://www.chrisgpt.fun", wait_until="networkidle"); await pg.wait_for_timeout(4000)
        await pg.get_by_role("button", name="PLAY").last.click()
        await pg.wait_for_timeout(7000); await pg.screenshot(path="writeup/figs/g_play.png")
        await pg.keyboard.type("not"); await pg.keyboard.press("Enter"); await pg.wait_for_timeout(4000)
        await pg.screenshot(path="writeup/figs/g_result.png", full_page=True)
        await b.close()
asyncio.run(main())
