"""Human vs ChrisGPT: what the logged guesses say (run once classmates have played).

Input: guess logs, either data/logs.jsonl (local server) or a CSV export of the Supabase `guesses`
table (columns: round_id, tier, player, guess, result, points, bot_points, ms).

1. Accuracy by tier, humans vs ChrisGPT, with bootstrap 95% CIs (L16).
2. Paired sign-flip permutation test over rounds: d_r = human exact-rate on round r - ChrisGPT exact (0/1).
3. Fano's inequality (L18): from the human error rate P_e,
       H(W | clip) <= h(P_e) + P_e * log2(|V| - 1)
   an upper bound on the bits of uncertainty students have about Chris's next word.
4. Logistic regression from scratch (L20), gradient ascent on the log-likelihood:
       P(human exact) = sigmoid(theta . [1, model_bits, context_seconds, log_word_frequency])

usage: python analysis/human_study.py [guesses.csv]
"""
import csv, json, math, random, sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
rng = random.Random(109)


def load_guesses():
    if len(sys.argv) > 1:
        return [dict(r) for r in csv.DictReader(open(sys.argv[1]))]
    rows = []
    for line in (ROOT / "data/logs.jsonl").read_text().splitlines():
        e = json.loads(line)
        if e.get("kind") == "guess":
            rows.append({"round_id": e["p_round"], "tier": e["p_tier"], "player": e["p_player"], "guess": e["p_guess"],
                         "result": e["p_result"], "points": e["p_points"], "bot_points": e["p_bot"], "ms": e["p_ms"]})
    return rows


def round_info(rid):
    for folder in ("rounds",):
        f = ROOT / "web" / folder / f"{rid}.json"
        if f.exists():
            return json.loads(f.read_text())
    return None


def bootstrap_ci(xs, B=2000):
    if not xs:
        return [None, None]
    means = sorted(sum(rng.choice(xs) for _ in xs) / len(xs) for _ in range(B))
    return [round(means[int(.025 * B)], 3), round(means[int(.975 * B)], 3)]


def h2(p):
    return 0.0 if p in (0, 1) else -p * math.log2(p) - (1 - p) * math.log2(1 - p)


def logistic_regression(X, y, lr=0.05, steps=4000):
    """Gradient ascent on sum_i [ y_i log s(x_i.theta) + (1-y_i) log(1 - s(x_i.theta)) ]  (L20)."""
    d = len(X[0]); theta = [0.0] * d
    # standardize features (except the bias) so one learning rate works for all
    mu = [0] + [sum(x[j] for x in X) / len(X) for j in range(1, d)]
    sd = [1] + [max(1e-9, math.sqrt(sum((x[j] - mu[j]) ** 2 for x in X) / len(X))) for j in range(1, d)]
    Z = [[(x[j] - mu[j]) / sd[j] if j else 1.0 for j in range(d)] for x in X]
    for _ in range(steps):
        grad = [0.0] * d
        for z, t in zip(Z, y):
            s = 1 / (1 + math.exp(-sum(a * b for a, b in zip(theta, z))))
            for j in range(d):
                grad[j] += (t - s) * z[j]          # d LL / d theta_j = sum (y - sigma) x_j
        theta = [th + lr * g / len(Z) for th, g in zip(theta, grad)]
    ll = sum(t * math.log(max(1e-12, 1 / (1 + math.exp(-sum(a * b for a, b in zip(theta, z))))))
             + (1 - t) * math.log(max(1e-12, 1 - 1 / (1 + math.exp(-sum(a * b for a, b in zip(theta, z))))))
             for z, t in zip(Z, y))
    return theta, ll


def main():
    rows = load_guesses()
    info = {}
    for r in rows:
        info.setdefault(r["round_id"], round_info(r["round_id"]))
    rows = [r for r in rows if info.get(r["round_id"])]
    players = {r["player"] for r in rows}
    print(f"{len(rows)} guesses from {len(players)} players on {len(info)} rounds\n")
    out = {"n_guesses": len(rows), "n_players": len(players), "tiers": {}}

    by_tier = defaultdict(list)
    for r in rows:
        by_tier[r["tier"]].append(r)
    V = 6000
    for tier in ("EASY", "MEDIUM", "HARD", "IMPOSSIBLE"):
        rs = by_tier.get(tier, [])
        if not rs:
            continue
        hum = [1 if r["result"] == "exact" else 0 for r in rs]
        rounds = {r["round_id"] for r in rs}
        bot = [1 if info[x]["model"]["top"][0]["w"] == info[x]["answer"]["norm"] else 0 for x in rounds]
        pe = 1 - sum(hum) / len(hum)
        fano = h2(pe) + pe * math.log2(V - 1)
        model_bits = sum(info[x]["model"]["bits_answer"] for x in rounds) / len(rounds)
        out["tiers"][tier] = {"human_exact": round(1 - pe, 3), "human_ci95": bootstrap_ci(hum),
                              "chrisgpt_exact": round(sum(bot) / len(bot), 3), "n": len(hum),
                              "fano_upper_bound_bits": round(fano, 2), "chrisgpt_bits_on_answer": round(model_bits, 2)}
        print(f"{tier:10s} humans {1-pe:5.1%} exact {bootstrap_ci(hum)}  ChrisGPT {sum(bot)/len(bot):5.1%}  "
              f"Fano: humans have <= {fano:.2f} bits of uncertainty; ChrisGPT spends {model_bits:.2f} bits on the answer")

    # paired sign-flip permutation test over rounds
    diffs = []
    for rid, rd in info.items():
        rs = [r for r in rows if r["round_id"] == rid]
        if rs:
            diffs.append(sum(r["result"] == "exact" for r in rs) / len(rs) - (rd["model"]["top"][0]["w"] == rd["answer"]["norm"]))
    if diffs:
        obs = sum(diffs) / len(diffs)
        perm = [sum(d * rng.choice((-1, 1)) for d in diffs) / len(diffs) for _ in range(10000)]
        p = (1 + sum(abs(x) >= abs(obs) for x in perm)) / (1 + len(perm))
        out["permutation_test"] = {"mean_human_minus_model": round(obs, 3), "p_two_sided": round(p, 4), "rounds": len(diffs)}
        print(f"\nhumans minus ChrisGPT exact-rate per round: {obs:+.3f}  (sign-flip permutation p = {p:.4f}, {len(diffs)} rounds)")

    # logistic regression: what makes a blank hard for humans?
    freq = defaultdict(int)
    for f in (ROOT / "data/words").glob("L*.json"):
        for w in json.loads(f.read_text())["words"]:
            freq[w["w"].lower().strip(".,?!\"'")] += 1
    X, y = [], []
    for r in rows:
        rd = info[r["round_id"]]
        X.append([1.0, rd["model"]["bits_answer"], rd["duration"], math.log(1 + freq.get(rd["answer"]["norm"], 0))])
        y.append(1 if r["result"] == "exact" else 0)
    if len(set(y)) == 2 and len(X) >= 20:
        theta, ll = logistic_regression(X, y)
        names = ["bias", "model bits (standardized)", "context seconds (std)", "log word frequency (std)"]
        out["logistic_regression"] = {"theta": dict(zip(names, [round(t, 3) for t in theta])), "log_likelihood": round(ll, 2)}
        print("\nlogistic regression P(human exact):", {n: round(t, 3) for n, t in zip(names, theta)})
    else:
        print("\n(need >= 20 guesses with both hits and misses for the logistic regression)")
    (ROOT / "results/human_study.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
