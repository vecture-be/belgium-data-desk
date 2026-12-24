import warnings;warnings.filterwarnings('ignore')
import sys,time,bisect;sys.path.insert(0,'hand')
from lib import *
from sklearn.neural_network import MLPClassifier
G=sys.argv[1];YY=(1969,1970) if G=='hand' else (1966,1967,1968)
M=pickle.load(open('hand/m2.pkl','rb')) if G=='hand' else None
import os
CACHE=f'hand/cache-{G}.pkl'
if os.path.exists(CACHE): L,X,ALT,DASH=pickle.load(open(CACHE,'rb'))
else:
    L=[(y,)+l for y in YY for l in lines(y) if sum(bool(c[0] or c[1]) for c in l[2])>=6]
    # every way to read a cell: list of glyph lists
    X=[];ALT={};DASH={}
    def add(gs):
        k=[]
        for g in gs: k.append(len(X));X.append(feat(g))
        return k
    for i,(y,p,k,cs,yy) in enumerate(L):
        for c,(gs,d,gs2) in enumerate(cs):
            if not gs: ALT[i,c]=[];DASH[i,c]=len(d)>0;continue
            base=add(gs);opts=[[]]
            for g,j in zip(gs,base):
                w=g[2]-g[0];o=[[j]] if w<60 else []
                if w>30: o+=[add(ps) for ps in pieces(g)]
                if not o: o=[[j]]
                opts=[a+b for a in opts for b in o]
                if len(opts)>12: opts=opts[:12]
            if len(gs2)>len(gs): opts=opts+[add(gs2)]
            full=opts[:]
            g0=gs[0];
            if len(gs)>1 and ((g0[3]-g0[1])<24 or g0[2]-g0[0]<9): opts=opts+[o[1:] for o in full[:2]]     # a speck before the number
            g1=gs[-1]
            if len(gs)>1 and ((g1[3]-g1[1])<22 or g1[2]-g1[0]<8): opts=opts+[o[:-1] for o in full[:2]]
            ALT[i,c]=opts;DASH[i,c]=False
    X=np.array(X);print(len(L),'lines',X.shape)
    L=[(l[0],l[1],l[2],None,l[4]) for l in L];pickle.dump((L,X,ALT,DASH),open(CACHE,'wb'),protocol=5)
def read(LP,i,c,n=8):
    """candidates (value, cost)"""
    if not ALT[i,c]: return [(0,.2 if DASH[i,c] else 2.5)]
    R={}
    for a,o in enumerate(ALT[i,c]):
        if not o or len(o)>7: continue
        lp=LP[o];top=np.argsort(-lp,1)[:,:4];b=[('',0.)]
        for z in range(len(o)): b=sorted([(s+str(d),q-lp[z,d]) for s,q in b for d in top[z]],key=lambda t:t[1])[:n*2]
        for s,q in b:
            if s[0]=='0' and len(s)>1: q+=4
            q+=.35*len(o)+(1. if a and len(o)<len(ALT[i,c][0]) else 0)
            v=int(s)
            if q<R.get(v,(99,))[0]: R[v]=(q,o,s)
    return sorted([(v,q[0]) for v,q in R.items()],key=lambda t:t[1])[:n]+[] , R

S=json.load(open(os.environ['BDD_OCR']+'/early-solved.json'));at=collections.defaultdict(list)
for i,l in enumerate(L): at[l[0],l[1]].append((l[4],i))
def line(y,p,z):
    c=at.get((y,p));
    if not c: return None
    d,i=min((abs(a-z),i) for a,i in c);return i if d<.005 else None
known={}
for r in S['rows']:
    if r['year'] in YY:
        s=r['src']['F'];i=line(r['year'],s[1],s[3])
        if i is None: continue
        for c,(v,(pr,_)) in enumerate(zip(r['x'],r['proof'])):
            if v is not None and ('k' in pr or 'c' in pr): known[i,c]=v
print('proven cells',len(known))
def pick(LP,i,c,v):
    t=str(v);o=[a for a in ALT[i,c] if len(a)==len(t)]
    if not o: return None
    if LP is None: return o[0] if len(o)==1 or o[0]==ALT[i,c][0] else None
    q=[(sum(LP[j,int(u)] for j,u in zip(a,t)),a) for a in o];b=max(q);return b[1] if b[0]>-9*len(t)**.5 else None
for r in range(2):
    t0=time.time()
    if M is not None: P=M.predict_proba(X);full=np.full((len(X),10),1e-6);full[:,M.classes_]=np.maximum(P,1e-6);LP=np.log(full)
    else: LP=None
    A=[];Y=[];no=0
    for (i,c),v in known.items():
        if not ALT[i,c]: no+=v!=0;continue
        o=pick(LP,i,c,v)
        if o is None: no+=1;continue
        A+=o;Y+=[int(u) for u in str(v)]
    A,Y=np.array(A),np.array(Y);print(r,'digits',len(A),'not usable',no,'agree',None if LP is None else round((LP[A].argmax(1)==Y).mean(),4),round(time.time()-t0),'s',flush=True)
    rs=np.random.RandomState(r)
    if len(A)>130000: k=rs.permutation(len(A))[:130000];A,Y=A[k],Y[k]
    im=X[A][:,:432].reshape(-1,24,18);dy,dx=rs.randint(-1,2,2);z=X[A].copy();z[:,:432]=np.clip(np.roll(np.roll(im,dy,1),dx,2)*rs.uniform(.85,1.1),0,1).reshape(-1,432)
    M=MLPClassifier((256,),alpha=1e-3,max_iter=9,random_state=r,batch_size=512).fit(np.concatenate([X[A],z]),np.concatenate([Y,Y]))
P=M.predict_proba(X);LP=np.log(np.maximum(P,1e-6));pickle.dump(M,open(f'hand/model-{G}.pkl','wb'))
C=[]
for i in range(len(L)):
    v=[]
    for c in range(13): u=read(LP,i,c);v.append(u if isinstance(u,list) else u[0])
    C.append((L[i][0],L[i][1],int(L[i][2]),v,L[i][4]))
ok=sum((C[i][3][c][0][0] if C[i][3][c] else None)==v for (i,c),v in known.items());print('proven cells read right at once',ok,'of',len(known),round(ok/len(known),4))
pickle.dump(C,open(f'hand/cand-{G}.pkl','wb'))
