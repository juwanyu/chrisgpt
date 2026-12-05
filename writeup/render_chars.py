import json, time, subprocess
from playwright.sync_api import sync_playwright
OUT = "writeup/figs/chars"
lec = json.load(open("data/lectures.json"))
CAMS = {"L04": "media/cM050_cam.mp4", "L05": "media/g006-6_cam.mp4", "L07": "media/cE004_cam.mp4", "L09": "media/cE010_cam.mp4"}
for L, cam in CAMS.items():
    subprocess.run(["/Users/justinyu/bin/ffmpeg", "-y", "-loglevel", "error", "-ss", "2", "-i", f"web/{cam}", "-frames:v", "1", f"{OUT}/real_{L}.jpg"], check=True)
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome"); pg = b.new_page(viewport={"width": 1440, "height": 900}, device_scale_factor=3)
    pg.goto("http://localhost:8109/", wait_until="networkidle"); time.sleep(.5)
    pg.evaluate("""(()=>{for(const id of ['start-card','boot']){const e=document.getElementById(id); if(e) e.style.display='none';}
                   const c=document.getElementById('cam-wrap'); if(c) c.classList.add('hidden');})()""")
    st = pg.locator("#stage").bounding_box(); k = st["width"] / 384
    full = {"x": st["x"], "y": st["y"], "width": st["width"], "height": st["height"]}
    def close():
        cx = pg.evaluate("window.__scene.state.chrisX")
        return {"x": st["x"] + max(0, cx - 22) * k, "y": st["y"] + 40 * k, "width": 100 * k, "height": 112 * k}
    def reset(loc, extra=""):
        pg.evaluate(f"""(()=>{{const s=window.__scene.state; __scene.setLocation('{loc}'); s.mood='talk'; s.prevMood='talk'; s.special=null;
            s.low={{type:'stand',t:0,dur:9999}}; s.viewQueue=[]; s.view='front'; s.facing=1; s.chrisX=96; s.recent=[]; s.lastSpecialT=1e9; {extra}}})()""")
    for L in CAMS:
        o = json.dumps({k2: v for k2, v in lec[L]["outfit"].items() if k2 in ("shirt", "pattern", "pants")})
        reset("quad", f"__scene.setOutfit({o}); s.head={{type:'aud',t:0,dur:9999}}; __scene._beat('explain');"); time.sleep(1.0)
        pg.screenshot(path=f"{OUT}/pix_{L}.png", clip=close())
    pg.evaluate("__scene.setOutfit({shirt:'#952326', pattern:'solid'})")
    for name, wait in [("thumbs", .6), ("glasses", 1.2), ("spin", .45), ("wave", .7), ("hop", .3), ("you", .7)]:
        reset("hewlett", f"__scene._beat('{name}');"); time.sleep(wait)
        pg.screenshot(path=f"{OUT}/beat_{name}.png", clip=close())
    for loc in ["quad", "hewlett", "gates", "dish", "memchu", "night"]:
        reset(loc, "s.chrisX=60;"); time.sleep(.6)
        pg.screenshot(path=f"{OUT}/scene_{loc}.png", clip=full)
    b.close()
print("done")
