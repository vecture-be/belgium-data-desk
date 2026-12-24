"""handwritten lines -> places, by print order and size of the population"""
import os
import pickle,json,csv,sys,unicodedata,re,numpy as np,collections
C=pickle.load(open('hand/cand-hand.pkl','rb'));known={k:v[10] for k,v in json.load(open('hand/known70.json')).items()}
ref=dict(known);ref.update(json.load(open('hand/ref68.json')))
MUN={r['nis']:r for r in csv.DictReader(open(os.environ['BDD_REPO']+'/scripts/archive-tables/vehicles/municipalities-early.csv',encoding='utf-8'))}
fold=lambda t:re.sub('[^a-z]','',re.sub(r'\b(st|ste|sint|saint|sainte)\b','s',unicodedata.normalize('NFKD',t.lower()).encode('ascii','ignore').decode()))
order=json.load(open('hand/order68.json'));has=set(order)
for n in ():
    u=int(MUN[n]['until'])
    if n in has or not 1968<=u<9999: continue
    fr=n[0] in '5689' or n[:2]=='25';key=lambda k:fold(MUN[k]['fr' if fr else 'nl'])
    ix=[i for i,k in enumerate(order) if k[:2]==n[:2] and k[0]!='T']
    if not ix: continue
    a=next((i for i in ix if key(order[i])>key(n)),ix[-1]+1);order.insert(a,n)
i=order.index('T23');order[i+1:i+1]=[] 
def triple(k):
    """[(population, cost)]: sums that are printed as total too; the total alone; men + women alone"""
    m0,f0,t0=(o[0][1] if o else 9 for o in k[8:11]);R={}
    pt=dict(k[10])
    for a,p in k[8][:9]:
        for m,q in k[9][:9]:
            c=(p-m0)+(q-f0)+(pt[a+m]-t0 if a+m in pt else 6);R[a+m]=min(R.get(a+m,99),c)
    for t,r in k[10][:9]: R[t]=min(R.get(t,99),r-t0+5)
    return sorted(R.items(),key=lambda t:t[1])[:40] or [(0,9)]
def run(y):
    L=[c for c in C if c[0]==y];T=[triple(c[3]) for c in L];n,m=len(L),len(order);r=np.array([ref.get(o,0) for o in order],float)
    cost=np.zeros((n,m),np.float32)
    for i,ts in enumerate(T):
        q=np.full(m,99.)
        for t,c in ts: q=np.minimum(q,.6*c+np.abs(np.log(max(t,1)/np.maximum(r,1)))/.012)
        cost[i]=np.where(r>0,np.minimum(q,14 if ts[0][1]<5 else 10),7)
    sk=7.5;D=np.zeros((n+1,m+1));D[0]=np.arange(m+1)*sk*.6;D[:,0]=np.arange(n+1)*sk;B=np.zeros((n+1,m+1),np.int8);B[0]=2;B[:,0]=1;ar=np.arange(m+1)*sk*.6
    for i in range(1,n+1):
        a=D[i-1,:-1]+cost[i-1];b=D[i-1,1:]+sk;t=np.minimum(a,b);run_=np.minimum.accumulate(np.concatenate([[D[i,0]],t])-ar)+ar;D[i]=run_;B[i,1:]=np.where(run_[1:]<t-1e-9,2,np.where(a<=b,0,1))
    i,j=n,m;P={}
    while i or j:
        b=B[i,j]
        if b==0: i-=1;j-=1;P[i]=j
        elif b==1: i-=1
        else: j-=1
    return L,T,P,cost
if __name__=='__main__':
    out={}
    for y in (1969,1970):
        L,T,P,cost=run(y);miss=[order[j] for j in range(len(order)) if j not in set(P.values()) and order[j] in known]
        bad=[(L[i][1],order[j],T[i][0],ref.get(order[j])) for i,j in P.items() if cost[i,j]>5 and order[j] in ref]
        un=[(L[i][1],L[i][2],T[i][0][0]) for i in range(len(L)) if i not in P and T[i][0][1]<5]
        print(y,'lines',len(L),'placed',len(P),'near',sum(cost[i,j]<5 for i,j in P.items()),'sums ok',sum(T[i][0][1]<5 for i in P),'not found',len(miss),miss[:40],'\n far',len(bad),bad[:25],'\n lines left',len(un),un[:60])
        ref.update({order[j]:min(T[i],key=lambda t:.6*t[1]+abs(np.log(max(t[0],1)/max(ref.get(order[j]) or t[0],1)))/.012)[0] for i,j in P.items() if cost[i,j]<8})
        byj={j:i for i,j in P.items()};add=0
        js=sorted(byj)
        for a,b in zip([-1]+js,js+[len(order)]):
            i0=byj[a] if a>=0 else -1;i1=byj[b] if b<len(order) else len(L)
            free=[i for i in range(i0+1,i1) if L[i][2]>800 and sum(bool(k) for k in L[i][3])>=10 and T[i][0][0]>20 and T[i][0][0]<250000];mis=[j for j in range(a+1,b) if order[j] in ref and order[j][0]!='T']
            if free and len(free)==len(mis) and len(free)<=3: P.update(zip(free,mis));add+=len(free)
        print(y,'filled in gaps',add)
        out[y]=[(L[i],order[j]) for i,j in P.items()]
    pickle.dump(out,open('hand/placed.pkl','wb'))
