"""cut the handwritten tables into cells and glyphs: page -> lines -> 13 cells -> glyph boxes"""
import os
import json,sys,pickle
from concurrent.futures import ProcessPoolExecutor
import fitz,numpy as np
from scipy import ndimage as nd
G=json.load(open(os.environ['BDD_REPO']+'/scripts/archive-tables/population/grids-more.json'))
V={**{y:'S220.A7FN_Mouvement_pop_Loop_bevolking_%d_01.pdf'%y for y in (1966,1967,1968)},1969:'S220.A7FN_Mouvement_pop_Loop_bevolking_1969_01.pdf',1970:'S220.A7F_Mouvement_pop_1971_02.pdf'}
def image(y,p):
    e=G[V[y]][str(p)][0];W=int((1960 if y>1968 else 2750)/(e[-2]-e[0]))
    q=fitz.open('pop/'+V[y])[p-1];q.set_cropbox(q.mediabox);s=W/q.rect.width
    x=q.get_pixmap(matrix=fitz.Matrix(s,s),colorspace=fitz.csGRAY);a=255-np.frombuffer(x.samples,np.uint8).reshape(x.height,x.stride)[:,:x.width].astype(np.float32)
    edge,t=G[V[y]][str(p)][:2];H=a.shape[0]
    return nd.affine_transform(a,[[1,0],[-t,1]],offset=[0,t*H/2],order=1),edge  # x_in = x_out - t*(y-H/2)
def cut(job):
    y,p=job;a,edge=image(y,p);H,W=a.shape;ink=a>110
    # vertical rules and horizontal rules
    def long(m,n,ax): return nd.binary_opening(m,np.ones((n,1) if ax==0 else (1,n)))
    rule=nd.binary_dilation(long(ink,110,0),np.ones((3,7)));hr=nd.binary_dilation(long(ink,150,1),np.ones((5,3)))
    top=np.nonzero(hr.sum(1)>W*.4)[0];y0=(top[top<H*.35].max() if (top<H*.35).any() else 0)+20
    m=ink&~rule&~hr;m[:y0]=0
    lab,n=nd.label(m,np.ones((3,3)));B=nd.find_objects(lab);C=[]
    E=np.array(edge)*W
    area=nd.sum(m,lab,range(1,n+1))
    for i,(b,ar) in enumerate(zip(B,area)):
        ys,xs=b;h,w=ys.stop-ys.start,xs.stop-xs.start;cx=(xs.start+xs.stop)/2
        if ar<40 or cx<E[0]-4 or cx>E[-1] or h>200: continue
        c=int(np.searchsorted(E,cx)-1);C.append([max(0,min(12,c)),xs.start,ys.start,xs.stop,ys.stop,int(ar),i+1])
    D=[c for c in C if (26 if y>1968 else 22)<c[4]-c[2]<75 and c[3]-c[1]<90]
    if len(D)<25: return y,p,None
    cy=np.array([(c[2]+c[4])/2 for c in D]);cx=np.array([(c[1]+c[3])/2 for c in D]);best=None
    for s in np.arange(-.03,.0301,.0015):
        h=np.bincount(np.round(cy-s*(cx-W/2)).astype(int).clip(0,H-1),minlength=H).astype(float);h=nd.gaussian_filter1d(h,4);q=(h**2).sum()
        if best is None or q>best[0]: best=(q,s,h)
    _,s,h=best;h=nd.gaussian_filter1d(h,5);pk=[i for i in range(2,H-2) if h[i]>=h[i-1] and h[i]>h[i+1] and h[i]>.06]
    q=[b-a_ for a_,b in zip(pk,pk[1:]) if b-a_<(70 if y>1968 else 125)];pitch=np.median(q) if len(q)>5 else 41.;keep=[]
    for i in sorted(pk,key=lambda i:-h[i]):
        if all(abs(i-j)>.6*pitch for j in keep): keep.append(i)
    keep=np.array(sorted(keep));L=[[[] for _ in range(13)] for _ in keep]
    for c,x0,y0_,x1,y1,ar,i in C:
        z=(y0_+y1)/2-s*((x0+x1)/2-W/2);k=int(np.argmin(abs(keep-z)));hh=y1-y0_
        rows=[k]
        if hh>1.55*min(pitch,50): rows=[int(np.argmin(abs(keep-(y0_+hh*f-s*((x0+x1)/2-W/2))))) for f in (.25,.75)];rows=sorted(set(rows))
        g=lab[y0_:y1,x0:x1]==i
        for r in rows:
            yy0,yy1=y0_,y1;gg=g
            if len(rows)>1:
                mid=int((keep[rows[0]]+keep[rows[1]])/2+s*((x0+x1)/2-W/2))-y0_;mid=max(5,min(hh-5,mid))
                if r==rows[0]: gg=g[:mid];yy1=y0_+mid
                else: gg=g[mid:];yy0=y0_+mid
            elif abs(keep[r]-z)>.62*pitch: continue
            q=np.nonzero(gg.any(1))[0]
            if len(q): L[r][c].append((x0,yy0+q[0],x1,yy0+q[-1]+1,gg[q[0]:q[-1]+1]))
    return y,p,dict(lines=[(int(k),[sorted(c,key=lambda t:t[0]) for c in l]) for k,l in zip(keep,L)],pitch=float(pitch),slope=float(s),edge=[float(e) for e in E],size=(W,H))
if __name__=='__main__':
    Y=[int(a) for a in sys.argv[1:]]
    J=[(y,int(p)) for y in Y[:1] for p in G[V[y]]]
    if len(Y)>1: J=J[Y[1]::Y[2]]
    with ProcessPoolExecutor(4) as ex: R={(y,p):d for y,p,d in ex.map(cut,J,chunksize=1)}
    pickle.dump(R,open(f'hand/cells-{"-".join(map(str,Y))}.pkl','wb'))
    print({k:len(d['lines']) if d else None for k,d in list(R.items())[::9]})
