"""volumes with a text layer: left page (classes, total, inhabitants, income), right page (averages, spread)"""
import fitz,glob,json,re,csv,collections,unicodedata
def rows(pg):
    W=sorted(pg.get_text('words'),key=lambda w:(w[1]+w[3])/2);R=[]
    for w in W:
        y=(w[1]+w[3])/2
        if R and y-R[-1][0]<3.6:R[-1][1].append(w)
        else:R.append([y,[w]])
    return [(y,sorted(ws)) for y,ws in R]
num=re.compile(r'^-?[\d.]*\d(,\d+)?$')
val=lambda s:float(s.replace('.','').replace(',','.'))
def read(p):
    d=fitz.open(p);out=[]
    for i in range(len(d)-1):
        a,b=d[i].get_text(),d[i+1].get_text()
        fr='commune' in a[:400].lower() and 'II - ' in a[:600]; nl='gemeente' in a[:400].lower() and 'II - ' in a[:600]
        if not(fr or nl):continue
        L=[];
        for y,ws in rows(d[i]):
            n=[w for w in ws if num.match(w[4]) and w[2]>150];nm=' '.join(w[4] for w in ws if w[2]<=150 or not num.match(w[4]))
            if len(n)==9:L.append((y,nm,[val(w[4]) for w in n]))
        R=[]
        for y,ws in rows(d[i+1]):
            n=[w for w in ws if num.match(w[4]) and w[2]<480];nm=' '.join(w[4] for w in ws if w[0]>462 and not num.match(w[4]))
            if len(n)>=8:R.append((y,nm,[val(w[4]) for w in n]))
        if len(L)>5 and len(R)>5:
            m={round(y):(nm,v) for y,nm,v in R}
            for y,nm,v in L:
                k=min(m,key=lambda q:abs(q-y)); r=m[k] if abs(k-y)<4 else None
                out.append([i+1,nm,v,r[1] if r else None,r[0] if r else None])
    return out
if __name__=='__main__':
    O={}
    for p in sorted(glob.glob('income/*_200[0-7]_A.pdf')):
        o=read(p);O[p[7:]]=o
        bad=[x for x in o if not x[3] or abs(x[2][8]/x[2][0]-x[3][0])>.51 or sum(x[2][1:7])!=x[2][0]]
        med=[x for x in o if x[3] and abs(x[3][2]/x[3][1]*100-x[3][3])>.012]
        print(p[16:],len(o),'pages',len({x[0] for x in o}),'bad',len(bad),[ (x[1],x[2],x[3]) for x in bad[:2]],'median',len(med),med[:1])
    json.dump(O,open('modern.json','w',encoding='utf8'),ensure_ascii=False)
