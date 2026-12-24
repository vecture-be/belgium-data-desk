import os
import pickle,json,csv,numpy as np,collections
from PIL import Image
S=(24,18)
def merge(c,lim=.6):
    """pieces of one digit back together: overlapping ones, and the loose flag of a 5"""
    c=[list(g) for g in c if g[2]-g[0]>=4 and g[3]-g[1]>=3]; out=[]
    big=[g for g in c if g[3]-g[1]>=16]; small=[g for g in c if g[3]-g[1]<16]
    if not big: return [],[g for g in small if g[2]-g[0]>=9]
    def join(a,b):
        x0,y0,x1,y1=min(a[0],b[0]),min(a[1],b[1]),max(a[2],b[2]),max(a[3],b[3]); m=np.zeros((y1-y0,x1-x0),bool)
        for g in (a,b): m[g[1]-y0:g[3]-y0,g[0]-x0:g[2]-x0]|=g[4]
        return [x0,y0,x1,y1,m]
    big.sort(key=lambda g:g[0]); out=[big[0]]
    for g in big[1:]:
        p=out[-1]; o=min(p[2],g[2])-max(p[0],g[0]); w=min(p[2]-p[0],g[2]-g[0])
        if o>lim*w and max(p[2],g[2])-min(p[0],g[0])<42: out[-1]=join(p,g)
        else: out.append(g)
    for s in small:
        k=min(range(len(out)),key=lambda i:max(out[i][0]-s[2],s[0]-out[i][2],0)+abs((out[i][0]+out[i][2]-s[0]-s[2])/2)*.1); b=out[k]
        if max(b[0]-s[2],s[0]-b[2],0)<8 and s[1]<(b[1]+b[3])/2 and s[1]>b[1]-14 and s[2]-s[0]>7: out[k]=join(b,s)
    return out,[]
def feat(g):
    m=g[4].astype(np.float32); h,w=m.shape; k=max(h/S[0],w/S[1]); nh,nw=max(1,round(h/k)),max(1,round(w/k))
    im=np.asarray(Image.fromarray((m*255).astype(np.uint8)).resize((nw,nh),Image.BOX),np.float32)/255
    o=np.zeros(S,np.float32); y,x=(S[0]-nh)//2,(S[1]-nw)//2; o[y:y+nh,x:x+nw]=im
    return np.concatenate([o.ravel(),[h/40,w/30,w/h]]).astype(np.float32)
def pieces(g):
    """ways to cut a wide glyph in 2 or 3"""
    m=g[4]; w=m.shape[1]; col=m.sum(0).astype(float); res=[]
    def part(a,b):
        q=np.nonzero(m[:,a:b].any(1))[0]; return [g[0]+a,g[1]+q[0],g[0]+b,g[1]+q[-1]+1,m[q[0]:q[-1]+1,a:b]] if len(q) else None
    for n in (2,3,4):
        if w<13*n+4 or w>36*n: continue
        cuts=[0]
        for k in range(1,n):
            c=int(w*k/n); r=max(3,int(w/n*.35)); a=max(cuts[-1]+6,c-r); b=min(w-6,c+r)
            if a>=b: break
            cuts.append(a+int(np.argmin(col[a:b]+.03*abs(np.arange(a,b)-c))))
        else:
            ps=[part(a,b) for a,b in zip(cuts,cuts[1:]+[w])]
            if all(p is not None for p in ps): res.append(ps)
    return res
def lines(y):
    import os
    f=f'hand/cells-{y}.pkl';R=pickle.load(open(f if os.path.exists(f) else 'hand/cells.pkl','rb')); out=[]
    for (yy,p),d in sorted(R.items()):
        if yy==y and d:
            for k,l in d['lines']: out.append((p,k,[merge(c)+(merge(c,.93)[0],) for c in l],round(k/d['size'][1],4)))
    return out
def order():
    """codes in print order, 1971"""
    L=json.load(open(os.environ['BDD_OCR']+'/pop-link.json',encoding='utf-8')); o=[]
    for f in L:
        if f['year']==1971 and f['lang']=='F' and f['arr']:
            for n,q,r in f['rows']:
                if n: o.append((r[0],r[1],n))
            if f['total']: o.append((f['total'][0],f['total'][1],'T'+f['arr']))
    return [n for *_,n in sorted(o)]

import heapq
def read(LP,ALT,DASH,i,c,n=14):
    """candidates (value, cost), cheapest first"""
    al=ALT[i,c]
    if not al: return [(0,.2 if DASH[i,c] else 2.5)]
    R={};base=len(al[0]);opts=[(o,1. if a and len(o)<base else 0.) for a,o in enumerate(al)]
    for o in al[:2]:  # the long upstroke of a 1 cut off as a digit of its own, or a stain
        if len(o)>1:
            opts.append((o[1:],3.))
            for z in range(1,len(o)): opts.append((o[:z]+o[z+1:],5.))
    seen=set()
    for o,extra in opts:
        t=tuple(o)
        if not o or len(o)>7 or t in seen: continue
        seen.add(t);lp=LP[o];top=np.argsort(-lp,1)[:,:4];b=[('',extra+.35*len(o))]
        for z in range(len(o)): b=heapq.nsmallest(20,[(s+str(d),q-lp[z,d]) for s,q in b for d in top[z]],key=lambda t:t[1])
        for s,q in b:
            if s[0]=='0' and len(s)>1: q+=4
            v=int(s)
            if q<R.get(v,99.): R[v]=q
    return heapq.nsmallest(n,R.items(),key=lambda t:t[1])
