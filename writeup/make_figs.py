"""Figures for the write-up, all from results/ and web/rounds (no new numbers)."""
import json, math
from pathlib import Path
import matplotlib; matplotlib.use("Agg")
import matplotlib.pyplot as plt
R = Path(__file__).resolve().parent.parent; F = R / "writeup/figs"
plt.rcParams.update({"font.family": "serif", "font.serif": ["CMU Serif", "Computer Modern Roman", "DejaVu Serif"], "mathtext.fontset": "cm", "font.size": 8, "axes.labelsize": 8, "xtick.labelsize": 7, "ytick.labelsize": 7, "axes.linewidth": .6, "xtick.major.width": .6, "ytick.major.width": .6, "axes.spines.top": False, "axes.spines.right": False,
                     "savefig.bbox": "tight", "savefig.pad_inches": 0.02})
INK, ACC, MUTE = "#9a9a9a", "#111111", "#bbbbbb"

# 1. model comparison
m = json.load(open(R / "results/models.json"))["models"]
names = ["Uni-\ngram", "EM\nmix", "Dir.\nEB", "Dir.\nheld-out", "Witten-\nBell"]
fig, ax = plt.subplots(figsize=(2.3, 1.75)); fig.subplots_adjust(left=.2, right=.97, bottom=.24, top=.95)
for i, x in enumerate(m):
    lo, hi = x["ci95"]; c = ACC if i == 4 else INK
    ax.bar(i, x["bits_per_word"], color=c, width=.65)
    ax.errorbar(i, x["bits_per_word"], yerr=[[x["bits_per_word"] - lo], [hi - x["bits_per_word"]]], color="k", capsize=2, lw=.8)
    ax.text(i, hi + .08, f'{x["bits_per_word"]:.2f}', ha="center", fontsize=6.5)
ax.set_xticks(range(5)); ax.set_xticklabels(names, fontsize=5.5); ax.set_ylim(5.5, 8.9)
ax.set_ylabel("bits / word")
fig.savefig(F / "models.pdf", bbox_inches=None)

# 2. scaling law
s = json.load(open(R / "results/scaling.json")); a, b, c = s["fit"]["a"], s["fit"]["b"], s["fit"]["c"]
fig, ax = plt.subplots(figsize=(2.3, 1.75)); fig.subplots_adjust(left=.2, right=.97, bottom=.24, top=.95)
ax.scatter([r["words"] for r in s["runs"]], [r["bits"] for r in s["runs"]], s=9, color=INK, alpha=.7, label="one run")
xs = [10 ** (3.9 + i * .02) for i in range(160)]
ax.plot(xs, [a * x ** -b + c for x in xs], color=ACC, lw=1.4, label=f"fit: ${a:.0f}\\,N^{{-{b:.2f}}}+{c:.2f}$")
ax.axhline(c, color=MUTE, ls="--", lw=.8); ax.text(1.2e4, c + .07, "floor ≈ 4.9 bits", fontsize=6, color="#555")
ax.set_xscale("log"); ax.set_xlabel("training words N"); ax.set_ylabel("bits / word"); ax.legend(fontsize=6, frameon=False, loc="upper right")
fig.savefig(F / "scaling.pdf", bbox_inches=None)

# 3. surprise after new concepts, per lecture
sp = json.load(open(R / "results/surprise.json")); L = sp["lectures"]
fig, ax = plt.subplots(figsize=(3.4, 1.55))
for i, l in enumerate(L):
    ax.bar(i, l["gap"], color=ACC if l["p"] < .05 else INK, width=.7)
ax.axhline(0, color="k", lw=.6)
ax.set_xticks(range(len(L))); ax.set_xticklabels([str(l["num"]) if i % 2 == 0 else '' for i, l in enumerate(L)], fontsize=6.5); ax.set_xlabel('lecture', fontsize=7)
ax.set_ylabel("extra bits/word", fontsize=7.5)
ax.set_ylim(-.15, 2.05); ax.text(.995, .97, f'{sp["lectures_with_positive_gap"]}/{sp["n"]} lectures positive\nsign test p = {sp["sign_test_p"]:.1e}',
        transform=ax.transAxes, ha="right", va="top", fontsize=6.5)
fig.savefig(F / "surprise.pdf")

# 4. a real round: ChrisGPT's distribution
rd = json.load(open(R / "web/rounds/cE001.json")); md = rd["model"]; top = md["top"][:8]
fig, ax = plt.subplots(figsize=(2.3, 1.75)); fig.subplots_adjust(left=.33, right=.97, bottom=.24, top=.95)
ys = list(range(len(top)))[::-1]
ax.barh(ys, [t["p"] for t in top], color=[ACC if t["w"] == rd["answer"]["norm"] else INK for t in top], height=.65)
ax.set_yticks(ys); ax.set_yticklabels([t["w"] for t in top], fontsize=6)
ax.set_xlabel("P(next word)")
fig.savefig(F / "round.pdf", bbox_inches=None)
print("ok", md["history"], top[:3], rd["answer"])
