# ChrisGPT video: shot list + talking points (target 5:00)

Say each beat in your own words: glance at the bullets, then talk. A natural, slightly messy
delivery is fine (and the rules give no credit for an AI-written script, so don't read lines off a page).
Screen-record with QuickTime (File > New Screen Recording) at chrisgpt.fun, face cam in a corner if you can.

| # | Time | On screen | Hit these points |
|---|------|-----------|------------------|
| 1 | 0:00–0:25 | Your face, then cut to a clip playing and stopping mid-sentence | Cold open: play one round live before explaining anything. Let the clip stop. "What's the next word?" Type your guess. |
| 2 | 0:25–0:55 | The reveal screen (probability bars) | This is ChrisGPT. Every chatbot (ChatGPT, Claude) is a next-word predictor. I built one from scratch with only CS109 math, trained only on Chris's 23 lectures (~277k words). You get to see one think. |
| 3 | 0:55–1:40 | Play a full game, Easy → Impossible | Rules: 4 rounds, you hear less each tier, 10 s to type. Narrate one surprise: when ChrisGPT nails a catchphrase, and when it whiffs on a rare word you got. |
| 4 | 1:40–2:40 | Lab / "How it works" page, or a whiteboard / iPad | **The math (the core of your grade).** MLE = counts ÷ counts → breaks on unseen phrases (prob 0). Fix = Beta prior from L14, generalized to a Dirichlet: add pseudo-counts from the shorter context. Witten-Bell: prior strength depends on how many different words follow a phrase. "law of total ___" vs "the ___". β fit by MLE. Write the posterior predictive formula by hand. |
| 5 | 2:40–3:15 | Result screen: "2.9 bits → 39 pts" | Scoring is entropy (L18): bits = −log₂ P = how many halvings from certain. Rare words pay more. Partial credit for meaning uses PMI = how much more two words co-occur than if independent (L2). Generic-word spam can't win (spamming one word scores under half of what ChrisGPT does). |
| 6 | 3:15–4:05 | Figure 2 (model bars + scaling curve), Figure 3 (surprise bars) | Witten-Bell wins: 6.29 bits/word, perplexity 79, bootstrap CIs. Scaling law has the same shape as for giant LLMs: more lectures help, diminishing returns. Coolest result: ChrisGPT gets more surprised right after Chris introduces a new concept, in 22 of 23 lectures (p ≈ 3×10⁻⁶). Surprise = "new idea being taught here." |
| 7 | 4:05–4:40 | "Study for the final" tab | Impact: study mode turns every lecture into fill-in-the-blank on 10 key terms (retrieval practice) before the Dec 9 final. It's also a randomized experiment: you practice a random 7 of 10, then a recall quiz measures the causal effect. And AI literacy: people see that "AI" is probability, not magic. |
| 8 | 4:40–5:00 | Your face, then the URL chrisgpt.fun | Close: one line on what you learned. Thank Chris for the recordings. Mention Claude helped write code (1 sentence). "Go beat ChrisGPT." |

## Before you hit record
- Open tabs: chrisgpt.fun (fresh game), the result screen, Lab page, Study tab, and `writeup/main.pdf` (figures).
- Do a dry run of a game so you know which round has a fun moment, then record a new game (rounds are random).
- Sound on (the clips are the hook). Close notifications.
- Keep it ≤ 5:00. Upload to YouTube as **Unlisted** and paste the link in Gradescope Q2.
- Rules: classmates may see it on Ed. No LLM-generated voice or video.
