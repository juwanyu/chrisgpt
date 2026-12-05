# ChrisGPT — video script (≈5:00, ~800 spoken words)

**SAY** = read this. **SHOW** = what's on screen. **TEXT** = on-screen caption.
Numbers match the paper exactly. Pace: ~160 words/min. Practise each math beat once out loud so it sounds like you.

---

## 0. Cold open (0:00–0:15)

**SHOW:** chrisgpt.fun, a clip playing, stops on the blank. No intro yet.

**SAY:**
Chris is about to say a word. A language model I built using nothing but CS109 has already locked in its guess. Now you have ten seconds.

---

## 1. Why (0:15–0:40)

**SHOW:** Face cam.

**SAY:**
Every LLM, ChatGPT, Claude, all of them, is just really good at one thing: predicting the next word. I love Krillion, where you win by guessing the niche word. I flipped it. In ChrisGPT you guess the *most likely* word, the one Chris would actually say. That's exactly the game a language model plays. So: if I build one from CS109 alone, and train it only on Chris's lectures, can you out-guess it?

---

## 2. The game (0:40–1:10)

**SHOW:** Play one round live → reveal → result card. Face cam bottom right.
**TEXT:** 23 lectures · 298,286 words · 186 rounds · 70 CS109 terms · points = closeness × surprise

**SAY:**
I transcribed 23 lectures, about three hundred thousand words with timestamps, so every round cuts at the exact word. Every answer is a CS109 term. Easy lets you hear up to twenty-six words. Impossible gives you three or four, under two seconds of Chris. Here's the twist: ChrisGPT isn't your opponent, it's the judge. Your points are how close you got, times how surprised ChrisGPT was by the real word. Words it saw coming are cheap. Words only someone who sat in that lecture would get pay the most. Beat its own guess and you get a trophy, and you're racing everyone else on the leaderboard.

---

## 3. Version one: counting (1:10–1:35)

**SHOW:** iPad/whiteboard, write live.
**TEXT:** P̂(w | h) = c(h, w) / c(h)

**SAY:**
Version one is the MLE. Look at the last three words, count what came next, divide. You get that by maximizing a multinomial likelihood with a Lagrange multiplier, and it's counts over counts. The problem: if Chris never said those exact three words, every word gets probability zero, and surprise, negative log of zero, is infinite. The model thinks the sentence is impossible.

---

## 4. The Beta prior, generalized (1:35–2:15)

**SHOW:** Write the formula, then put up Table 1 from the paper.
**TEXT:** P(w | h) = [ c(h,w) + α·P(w | h′) ] / [ c(h) + α ]

**SAY:**
The fix is Lecture 14. With a Beta prior you add imaginary counts before you see data. With six thousand possible words, the Beta becomes a Dirichlet. I center the prior on what a shorter context predicts, and the posterior predictive is this: real counts plus alpha times the shorter context, over total plus alpha. It's literally the Beta update with more words.
Here's a real one. After "law of total", Chris said "probability" 28 times out of 42. The counts say 0.67, the shorter context says 0.55, and blending them gives 0.64.

---

## 5. Witten-Bell (2:15–2:40)

**SHOW:** Circle λ on the board.
**TEXT:** α(h) = β · T(h) · β = 4 (fit by MLE)

**SAY:**
How much should you trust the counts? It depends on the phrase. After "law of total", Chris has only said three different words, so trust the counts. After "the", he's said fifteen hundred different words, so lean on the prior. Witten-Bell makes alpha grow with the number of distinct words seen, and I fit its scale, beta, by maximum likelihood. Beta came out to four.

---

## 6. Did it work? (2:40–3:15)

**SHOW:** Figure 5 (model bars), then the scaling fit.
**TEXT:** 6.29 bits/word · perplexity 79 · won 2,000/2,000 bootstrap resamples

**SAY:**
I tested on four lectures it never saw, using cross-entropy from the information theory lecture. Witten-Bell got 6.29 bits per word. Two to the 6.29 is 79, so at every word it's as unsure as picking from 79 words, out of almost six thousand. I bootstrapped the test set two thousand times and it beat every other version every single time. And as I add lectures, the error drops along a power law, the same shape as the scaling laws for giant LLMs.

---

## 7. Scoring is CS109 (3:15–3:50)

**SHOW:** Result card, then write PMI.
**TEXT:** value = 10 + 10·bits · Easy ≈ 28 pts → Impossible ≈ 108 pts · PMI(w,c) = log₂ P(w,c) / P(w)P(c)

**SAY:**
So how is surprise turned into points? Information theory. A word's value is its surprise in bits, how many times ChrisGPT's probability has to halve: ten points plus ten per bit. "Complement" was 13%, that's 2.9 bits, so 39 points. On Easy a perfect guess averages 28 points. On Impossible, 108. Close guesses get partial credit through PMI: how far two words are from independent. "Bayes" and "theorem" score 8.4 bits. "The" and "probability", only 1.5. And you can't cheese it: a word only "fits the sentence" if the clip makes it at least twice as likely as usual. Spamming "probability" gets 12.7% closeness. ChrisGPT gets 46.

---

## 8. The coolest finding (3:50–4:25)

**SHOW:** Figure 4 (surprise bars), then the Lecture 18 surprise map on the site.
**TEXT:** 22 / 23 lectures · P(X ≥ 22) = 24 / 2²³ ≈ 2.9 × 10⁻⁶

**SAY:**
My favorite part. I found each lecture's key terms with KL divergence against the rest of the course, then measured surprise in the 20 seconds after each one first shows up. Surprise went up in 22 of 23 lectures. If there were no effect, each lecture is a coin flip, so that's a binomial: 24 over two to the 23, about three in a million. The model's surprise is a map of where new ideas start. That's where you should rewind.

---

## 9. Study mode + close (4:25–5:00)

**SHOW:** "Study for the final" tab → recall quiz → face cam → end card chrisgpt.fun.

**SAY:**
That's why there's a study mode for the December 9th final. It's a randomized experiment too: you practice a random seven of ten terms, the other three are held out, and since practice is random, the difference in recall is a causal effect.
The biggest thing I learned is that the math in this class isn't just homework. It's what's inside these models. Thank you Chris for the lectures. Claude helped me write the code and drafts. Go to chrisgpt.fun, out-guess ChrisGPT, and get on the leaderboard.

---

### Recording notes
- Sections 3–5 are your sophistication score. Write the formulas by hand on camera; don't just show slides.
- If you're running long, cut the scaling-law sentence in §6 first, then the PMI examples in §7.
- Upload as **Unlisted** on YouTube and paste the link into Gradescope Q2.
