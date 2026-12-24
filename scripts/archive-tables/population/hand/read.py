import warnings;warnings.filterwarnings('ignore')
import sys,time;sys.path.insert(0,'hand')
from lib import *
from sklearn.neural_network import MLPClassifier
M=pickle.load(open('hand/m2.pkl','rb'))
L=[(y,)+l for y in (1969,1970) for l in lines(y) if sum(bool(c[0] or c[1]) for c in l[2])>=6]
# every way to read a cell: list of glyph lists
X=[];ALT={};DASH={}
def add(gs):
    k=[]
    for g in gs: k.append(len(X));X.append(feat(g))
    return k
for i,(y,p,k,cs) in enumerate(L):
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
for r in range(3):
    t0=time.time();P=M.predict_proba(X);full=np.full((len(X),10),1e-5);full[:,M.classes_]=np.maximum(P,1e-5);LP=np.log(full);A=[];Y=[];ok=[0,0];n1=0
    for i in range(len(L)):
        c=[read(LP,i,k) for k in (8,9,10)]
        if any(isinstance(u,list) for u in c): continue
        best=min(((qa+qb+qt,a,b) for a,qa in c[0][0] for b,qb in c[1][0] for t,qt in c[2][0] if a+b==t),default=None)
        if best is None or best[0]>(16 if r else 12): continue
        ok[L[i][0]-1969]+=1
        for u,v in zip(c,(best[1],best[2],best[1]+best[2])):
            q,o,s=u[1][v];A+=o;Y+=[int(z) for z in s]
    A,Y=np.array(A),np.array(Y);ag=(P[A].argmax(1)==np.searchsorted(M.classes_,Y)).mean();print(r,'M+F=T',ok,'of',[sum(l[0]==y for l in L) for y in (1969,1970)],'digits',len(A),'agree',round(ag,4),round(time.time()-t0),'s',flush=True)
    if r==2: break
    rs=np.random.RandomState(r);XA=[X[A]];YA=[Y]
    im=X[A][:,:432].reshape(-1,24,18)
    for _ in range(2):
        dy,dx=rs.randint(-1,2,2);z=X[A].copy();z[:,:432]=np.clip(np.roll(np.roll(im,dy,1),dx,2)*rs.uniform(.85,1.1),0,1).reshape(-1,432);XA.append(z);YA.append(Y)
    M=MLPClassifier((256,),alpha=1e-3,max_iter=10,random_state=r,batch_size=256).fit(np.concatenate(XA),np.concatenate(YA))
pickle.dump(M,open('hand/m2.pkl','wb'))
C=[(L[i][0],L[i][1],int(L[i][2]),[ (u if isinstance(u:=read(LP,i,c),list) else u[0]) for c in range(13)]) for i in range(len(L))]
pickle.dump(C,open('hand/cand.pkl','wb'))
