import sys;sys.path.insert(0,'hand')
from lib import *
from concurrent.futures import ProcessPoolExecutor
def part(a):
    G,k,n=a;L,X,ALT,DASH=pickle.load(open(f'hand/cache-{G}.pkl','rb'));M=pickle.load(open(f'hand/model-{G}.pkl','rb'));I=range(len(L)*k//n,len(L)*(k+1)//n)
    need=sorted({j for i in I for c in range(13) for o in ALT[i,c] for j in o});lo,hi=need[0],need[-1]+1;P=np.log(np.maximum(M.predict_proba(X[lo:hi]),1e-6))
    A={(i,c):[[j-lo for j in o] for o in ALT[i,c]] for i in I for c in range(13)}
    return [(L[i][0],L[i][1],int(L[i][2]),[read(P,A,DASH,i,c) for c in range(13)],L[i][4]) for i in I]
if __name__=='__main__':
    G=sys.argv[1]
    with ProcessPoolExecutor(6) as ex: C=[x for p in ex.map(part,[(G,k,6) for k in range(6)]) for x in p]
    pickle.dump(C,open(f'hand/cand-{G}.pkl','wb'));print(G,len(C))
