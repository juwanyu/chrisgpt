import sys, math; sys.path.insert(0,"scripts")
from collections import Counter
from meaning import Meaning, corpus
toks = corpus(); N=len(toks); cnt=Counter(toks)
pair=Counter()
for i,w in enumerate(toks):
    for j in range(max(0,i-3),min(N,i+4)):
        if j!=i: pair[(w,toks[j])]+=1
P=sum(pair.values())
def pmi(a,b):
    pab=pair[(a,b)]/P; pa=cnt[a]/N; pb=cnt[b]/N
    print(f"{a},{b}: c(a)={cnt[a]} c(b)={cnt[b]} c(ab within3)={pair[(a,b)]} pmi={math.log2(pab/(pa*pb)):.2f}")
pmi("bayes","theorem"); pmi("expected","value"); pmi("the","probability"); pmi("variance","standard"); pmi("poisson","lambda")
m=Meaning(toks)
for a,b in [("curve","integral"),("curve","area"),("variance","deviation"),("poisson","binomial")]:
    print(a,b,round(m.cos(a,b),3))
print("near curve", [w for _,w in m.similar("curve",12)])
