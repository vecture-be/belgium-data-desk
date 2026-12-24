import os
import json,collections
L=json.load(open(os.environ['BDD_OCR']+'/early-named.json',encoding='utf-8'))
def top(r,c):
    k=collections.Counter(q[1] for q in r[3] if q[0]==c).most_common(1);return k[0][0] if k else None
o=[];R={}
for y in (1967,1968):
    for f in L:
        if f['year']==y and f['arr']:
            for n,q,r in f['rows']:
                if y==1968: o.append((r[0],r[1],n or '?'))
                m,w,t=(top(r,c) for c in(8,9,10))
                if n and None not in (m,w,t) and m+w==t: R[n]=t
            if f['total']:
                if y==1968: o.append((f['total'][0],f['total'][1],'T'+f['arr']))
                t=top(f['total'],10)
                if t: R['T'+f['arr']]=t
o=[n for *_,n in sorted(o)];old=json.load(open('hand/order.json'));s=set(o);miss=[n for n in old if n not in s];print(len(o),'missing',miss)
for n in miss:
    i=old.index(n);k=next(old[j] for j in range(i-1,-1,-1) if old[j] in s);o.insert(o.index(k)+1,n);s.add(n)
json.dump([n for n in o if n!='?'],open('hand/order68.json','w'));json.dump(R,open('hand/ref68.json','w'))
