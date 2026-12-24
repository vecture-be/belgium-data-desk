import sys;sys.path.insert(0,'hand')
from lib import *
from sklearn.cluster import MiniBatchKMeans
from PIL import ImageDraw
X=[];
for y in (1969,1970):
    for p,k,cs in lines(y):
        for gs,d in cs:
            for g in gs:
                if g[2]-g[0]<40 and g[3]-g[1]>20: X.append(feat(g))
X=np.array(X);print(X.shape);A=X[:,:S[0]*S[1]]
K=MiniBatchKMeans(100,random_state=1,n_init=3,batch_size=4096).fit(A);c=K.labels_
im=Image.new('L',(10*190,10*62),255);dr=ImageDraw.Draw(im)
for i in range(100):
    x,y=(i%10)*190,(i//10)*62;js=np.nonzero(c==i)[0];dr.text((x+2,y+2),f'{i}',fill=0)
    if len(js):
        o=js[np.argsort(((A[js]-K.cluster_centers_[i])**2).sum(1))];pick=[None]+[o[int(len(o)*q)] for q in (.05,.5,.8)]
        for t,j in enumerate(pick):
            v=K.cluster_centers_[i] if j is None else A[j];im.paste(Image.fromarray((255-255*np.clip(v,0,1).reshape(S)).astype(np.uint8)).resize((36,48)),(x+22+t*40,y+8))
im.save('hand/clust.png');pickle.dump(K,open('hand/k.pkl','wb'))
