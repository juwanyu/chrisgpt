"""Play a whole daily challenge in real Chrome (3x speed), screenshot key screens, post to leaderboard."""
import json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8109"
W, H = (int(x) for x in (sys.argv[2] if len(sys.argv) > 2 else "1440x900").split("x"))
tag = sys.argv[3] if len(sys.argv) > 3 else "day"
name = sys.argv[4] if len(sys.argv) > 4 else "Tester"
ROOT = Path("/Users/justinyu/chrisgpt")
out = ROOT / "data/shots"
def rounds_for(page):
    gid = page.evaluate("new URLSearchParams(location.search).get('game')") or page.inner_text("#day-label").split("#")[1].split()[0]
    gid = gid if gid.startswith("g") else f"g{int(gid):03d}"
    day = json.load(open(ROOT / f"web/games/{gid}.json"))
    return gid, [json.load(open(ROOT / f"web/rounds/{r}.json")) for r in day["rounds"]]
plan = ["exact", "top", "", "exact", "sad", "top", "exact"]  # "" = let the clock run out

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
    pg = b.new_page(viewport={"width": W, "height": H})
    logs = []
    pg.on("console", lambda m: logs.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: logs.append(f"PAGEERROR: {e}"))
    pg.on("response", lambda r: logs.append(f"HTTP {r.status} {r.url}") if r.status >= 400 else None)
    if not ("localhost" in BASE or "127.0.0.1" in BASE):  # live site: block all database writes (scores, guess logs)
        pg.route("**/rest/v1/rpc/**", lambda route: route.fulfill(status=200, body="null", content_type="application/json"))
    pg.add_init_script("const _p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function(){ this.playbackRate = 3; return _p.call(this); };")
    pg.goto(BASE, wait_until="networkidle")
    time.sleep(1)
    pg.screenshot(path=str(out / f"{tag}_0_title.png"))
    gid, rounds = rounds_for(pg)
    print("playing", gid)
    pg.click("#start-btn")
    time.sleep(0.6)
    pg.screenshot(path=str(out / f"{tag}_0_banner.png"))
    for k, r in enumerate(rounds):
        pg.wait_for_selector(".blank.ready input", timeout=30000)
        time.sleep(0.3); pg.screenshot(path=str(out / f"{tag}_r{k+1}_blank.png"))
        g = {"exact": r["answer"]["norm"], "top": r["model"]["top"][0]["w"] if r["model"]["top"][0]["w"] != r["answer"]["norm"] else r["model"]["top"][1]["w"]}.get(plan[k], plan[k])
        if g:
            pg.keyboard.type(g, delay=10)
            pg.keyboard.press("Enter")
        else:
            time.sleep(3.2); pg.screenshot(path=str(out / f"{tag}_1_timer.png"))
        pg.wait_for_selector("#result-card:not(.hidden)", timeout=10000)
        time.sleep(1.6)
        if k in (0, 1, 2, 3):
            pg.screenshot(path=str(out / f"{tag}_2_result_r{k+1}.png"))
        print(f"R{k+1} {r['tier']:10s} guess={g!r:16} answer={r['answer']['norm']!r:12} score={pg.inner_text('#score')}")
        pg.click("#next-btn")
    pg.wait_for_selector("#endscreen:not(.hidden)", timeout=10000)
    time.sleep(2.5)
    pg.screenshot(path=str(out / f"{tag}_3_end.png"))
    pg.evaluate("document.querySelector('.end-left').style.maxHeight='none'")
    pg.locator(".end-left").screenshot(path=str(out / f"{tag}_3_report.png"))
    pg.evaluate("document.querySelector('.end-left').style.maxHeight=''")
    if "localhost" in BASE or "127.0.0.1" in BASE:  # never post test scores to the real leaderboard
        pg.fill("#lb-name", name)
        pg.click("#lb-submit")
        time.sleep(1)
        pg.screenshot(path=str(out / f"{tag}_4_board.png"))
        print("board:", pg.inner_text("#lb").replace("\n", " | "))
    # unlimited play: NEXT GAME must load a different, unplayed game
    pg.click("#again-btn"); time.sleep(4.5)
    gid2, _ = rounds_for(pg)
    print("next game:", gid2, "(different)" if gid2 != gid else "(SAME - BUG)", "| kicker:", pg.inner_text("#start-kicker"))
    print("\n".join(logs) or "no errors")
    b.close()
