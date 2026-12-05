import asyncio
from playwright.async_api import async_playwright
B = "http://localhost:8109"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", args=["--autoplay-policy=no-user-gesture-required"])
        pg = await b.new_page(viewport={"width": 1280, "height": 1000}, device_scale_factor=2)
        await pg.goto(B + "/?study=", wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.screenshot(path="writeup/figs/web_picker.png")
        await pg.goto(B + "/?study=L14", wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.click("#start-btn"); await pg.wait_for_timeout(9000)
        await pg.screenshot(path="writeup/figs/web_study.png")
        await pg.goto(B + "/lab.html", wait_until="networkidle"); await pg.wait_for_timeout(3000)
        await pg.screenshot(path="writeup/figs/web_lab.png", full_page=True)
        await b.close()
asyncio.run(main())
