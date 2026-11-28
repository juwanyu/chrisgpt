"""ChrisGPT server: static site + daily leaderboard API (Python stdlib only).

GET  /api/leaderboard?day=YYYY-MM-DD        -> {"day", "entries": [{name, score, exact, bits, rank}]}
POST /api/leaderboard  {day, player, name, score, exact, bits, rounds}
     One entry per player per day (first submission counts). Scores are re-checked
     against each round file so nobody can post 999999.

run: python3 server.py [port]   (default 8109)
"""
import json, re, sys, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DB = ROOT / "data/leaderboard.json"
LOG = ROOT / "data/logs.jsonl"   # local stand-in for the Supabase guesses/survey tables
LOCK = threading.Lock()
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MULT = {"EASY": 1, "MEDIUM": 2, "HARD": 3, "IMPOSSIBLE": 5}
EXACT = 100


def load_db():
    return json.loads(DB.read_text()) if DB.exists() else {}


def max_score(day):
    d = json.loads((WEB / f"days/{day}.json").read_text())
    total = 0
    for rid in d["rounds"]:
        r = json.loads((WEB / f"rounds/{rid}.json").read_text())
        total += EXACT * MULT[r["tier"]]
    return int(total), len(d["rounds"])


def board(db, day):
    rows = sorted(db.get(day, {}).values(), key=lambda e: (-e["score"], e["t"]))
    return [{"name": e["name"], "score": e["score"], "exact": e["exact"], "bits": e["bits"], "rank": k + 1,
             "you": False, "player": e["player"]} for k, e in enumerate(rows)]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(WEB), **kw)

    def log_message(self, *a):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/leaderboard":
            q = parse_qs(u.query)
            day, player = q.get("day", [""])[0], q.get("player", [""])[0]
            if not DAY_RE.match(day):
                return self.send_json({"error": "bad day"}, 400)
            with LOCK:
                rows = board(load_db(), day)
            for r in rows:
                r["you"] = r.pop("player") == player and bool(player)
            return self.send_json({"day": day, "entries": rows[:50], "total": len(rows)})
        if u.path == "/api/survey_stats":
            counts = {}
            if LOG.exists():
                for line in LOG.read_text().splitlines():
                    e = json.loads(line)
                    if e.get("kind") == "survey":
                        k = (e["p_phase"], e["p_answer"]); counts[k] = counts.get(k, 0) + 1
            return self.send_json([{"phase": p, "answer": a, "n": n} for (p, a), n in counts.items()])
        if u.path == "/api/quiz_stats":
            agg = {}
            if LOG.exists():
                for line in LOG.read_text().splitlines():
                    e = json.loads(line)
                    if e.get("kind") == "quiz":
                        a = agg.setdefault(e["p_practiced"], {"n": 0, "correct": 0, "players": set()})
                        a["n"] += 1; a["correct"] += bool(e["p_correct"]); a["players"].add(e["p_player"])
            return self.send_json([{"practiced": k, "n": v["n"], "correct": v["correct"], "players": len(v["players"])} for k, v in agg.items()])
        return super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path == "/api/log":
            n = int(self.headers.get("Content-Length", "0"))
            if 0 < n < 4000:
                with LOCK, LOG.open("a") as f:
                    f.write(json.dumps({**json.loads(self.rfile.read(n)), "t": time.time()}) + "\n")
            return self.send_json({"ok": True})
        if urlparse(self.path).path != "/api/leaderboard":
            return self.send_json({"error": "not found"}, 404)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if n > 20_000:
                raise ValueError
            e = json.loads(self.rfile.read(n))
            day, player = str(e["day"]), str(e["player"])[:64]
            name = re.sub(r"[^\w .'-]", "", str(e["name"]))[:16].strip() or "anon"
            score, exact, bits = int(e["score"]), int(e["exact"]), float(e["bits"])
            if not DAY_RE.match(day) or not player:
                raise ValueError
            top, n_rounds = max_score(day)
            if not (0 <= score <= top and 0 <= exact <= n_rounds and 0 <= bits < 1000):
                raise ValueError
        except Exception:
            return self.send_json({"error": "bad entry"}, 400)
        with LOCK:
            db = load_db()
            day_rows = db.setdefault(day, {})
            if player not in day_rows:  # first submission of the day counts
                day_rows[player] = {"name": name, "score": score, "exact": exact, "bits": round(bits, 2),
                                    "player": player, "t": time.time()}
                DB.parent.mkdir(parents=True, exist_ok=True)
                tmp = DB.with_suffix(".tmp")
                tmp.write_text(json.dumps(db))
                tmp.replace(DB)
            rows = board(db, day)
        for r in rows:
            r["you"] = r.pop("player") == player
        return self.send_json({"day": day, "entries": rows[:50], "total": len(rows)})


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8109
    print(f"ChrisGPT on http://localhost:{port}")
    ThreadingHTTPServer(("", port), Handler).serve_forever()
