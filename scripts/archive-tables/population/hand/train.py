import warnings;warnings.filterwarnings('ignore')
import sys,time;sys.path.insert(0,'hand')
from lib import *
from sklearn.neural_network import MLPClassifier
known=json.load(open('hand/known70.json'));order=[n for n in json.load(open('hand/order.json')) if n in known]
L=[l for l in lines(1970) if sum(bool(c[0] or c[1]) for c in l[2])>=8 and all(l[2][c][0] for c in (8,9,10))]
print(len(L),'lines',len(order),'expected')
F={};gl=[]
for i,(p,k,cs) in enumerate(L):
    for c,(gs,d) in enumerate(cs): F[i,c]=list(range(len(gl),len(gl)+len(gs)));gl+=[feat(g) for g in gs]
X=np.array(gl);wide=X[:,-2]*30;print(X.shape)
nd_=np.array([[sum(max(1,round(wide[j]/30)) if wide[j]>38 else 1 for j in F[i,c]) for c in range(13)] for i in range(len(L))])
ex=np.array([[len(str(v)) if v else 0 for v in known[n]] for n in order])
def align(cost,skipL=9.,skipO=9.):
    n,m=cost.shape;D=np.full((n+1,m+1),1e9);B=np.zeros((n+1,m+1),np.int8);D[0]=np.arange(m+1)*skipO;D[:,0]=np.arange(n+1)*skipL;B[0]=2;B[:,0]=1
    for i in range(1,n+1):
        a=D[i-1,:-1]+cost[i-1];b=D[i-1,1:]+skipL;t=np.minimum(a,b);w=np.where(a<=b,0,1);prev=D[i,0]
        # running minimum along the order
        run=np.minimum.accumulate(np.concatenate([[prev],t])-np.arange(m+1)*skipO)+np.arange(m+1)*skipO
        D[i]=run;B[i,1:]=np.where(run[1:]<t-1e-9,2,w)
    i,j=n,m;out=[]
    while i or j:
        b=B[i,j]
        if b==0: i-=1;j-=1;out.append((i,j))
        elif b==1: i-=1
        else: j-=1
    return out[::-1],D[n,m]
W=np.array([1]*8+[3,3,3]+[1,.5]);cost=np.zeros((len(L),len(order)))
for c in range(13): cost+=W[c]*np.minimum(abs(nd_[:,c][:,None]-ex[:,c][None]),2)
pairs,q=align(cost);print('digit counts',len(pairs),q)
def examples(pairs,ok=None):
    A=[];y=[]
    for i,j in pairs:
        for c in (8,9,10):
            t=str(known[order[j]][c]);f=F[i,c]
            if len(f)==len(t) and max(wide[f])<45: A+=f;y+=[int(u) for u in t]
    return A,y
K=pickle.load(open('hand/k.pkl','rb'));LAB=np.array([-1 if u=='-' else int(u) for u in '8 7 - 1 4 2 6 3 2 1 0 1 2 6 1 9 5 5 4 4 - 3 9 1 6 9 0 8 2 5 4 1 1 4 5 3 9 7 2 1 7 8 4 9 6 1 3 2 2 7 6 0 5 - 1 2 8 1 - 1 0 2 9 5 5 3 3 0 1 2 4 1 2 1 1 4 3 4 0 5 8 3 2 3 6 - 7 4 4 1 2 5 9 3 5 1 - 2 1 3'.split()])
for r in range(4):
    t0=time.time()
    if r==0: y=LAB[K.predict(X[:,:432])];A=np.nonzero((y>=0)&(wide<40))[0];y=y[A]
    else: A,y=examples([(i,j) for i,j in pairs if cost[i,j]<5]);A=np.array(A);y=np.array(y)
    if r: # leave out what the last round finds impossible
        keep=P[A,y]>.001;print('kept',keep.mean());A,y=A[keep],y[keep]
    M=MLPClassifier((160,),alpha=1e-3 if r else 1e-1,max_iter=12 if r else 8,early_stopping=False,random_state=r,batch_size=256).fit(X[A],y);P=M.predict_proba(X);acc=(P[A].argmax(1)==y).mean()
    # line cost by likelihood of the three populations
    LP=np.log(P+1e-4);cost=np.full((len(L),len(order)),30.)
    byl=[[[] for _ in range(9)] for _ in range(3)]
    for ci,c in enumerate((8,9,10)):
        T=[str(known[n][c]) for n in order]
        for k in range(1,9):
            js=[j for j,t in enumerate(T) if len(t)==k];iis=[i for i in range(len(L)) if len(F[i,c])==k]
            if not js or not iis: continue
            dg=np.array([[int(u) for u in T[j]] for j in js]);S_=sum(-LP[[F[i,c][z] for i in iis]][:,dg[:,z]] for z in range(k))/k
            cost[np.ix_(iis,js)]+=S_*4-10
    pairs,q=align(cost,16,16);good=sum(cost[i,j]<6 for i,j in pairs);print(r,'glyphs',len(A),'fit',round(acc,3),'pairs',len(pairs),'sure',good,round(time.time()-t0),'s',flush=True)
pickle.dump((M,[(L[i][0],L[i][1],order[j],float(cost[i,j])) for i,j in pairs]),open('hand/m1.pkl','wb'))
