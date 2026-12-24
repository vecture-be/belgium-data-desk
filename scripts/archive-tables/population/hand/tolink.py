"""handwritten readings in the shape of the typed ones: rows for the recapitulation, blocks for the proof"""
import pickle,json,collections
A=os.environ['BDD_OCR']+'/';PDF={1969:'S220.A7FN_Mouvement_pop_Loop_bevolking_1969_01.pdf',1970:'S220.A7F_Mouvement_pop_1971_02.pdf'}
C=pickle.load(open('hand/cand-hand.pkl','rb'));placed=pickle.load(open('hand/placed.pkl','rb'));cells=pickle.load(open('hand/cells.pkl','rb'));R=json.load(open(A+'more-rows.json',encoding='utf-8'))
def row(c):
    y,p,k,v,z=c;near=[r for r in R[PDF[y]] if r[0]==p and r[2]];n=min(near,key=lambda r:abs(r[1]-z),default=None);lab=n[2] if n and abs(n[1]-z)<.0045 else []
    out=[]
    for col,o in enumerate(v):
        b=o[0][1] if o else 0
        for val,q in o:
            w=max(0,7-round(q-b)) if q-b<=9 else 0
            if q-b<=9: out+=[[col,int(val),'h']]*max(1,w)
    return [p,round(z,4),lab,out]
rows={PDF[y]:[row(c) for c in C if c[0]==y] for y in PDF};link=[]
def top(r,c):
    k=collections.Counter(q[1] for q in r[3] if q[0]==c).most_common(1);return k[0][0] if k else None
def best3(r):  # most likely reading in which men and women add up
    c=[collections.Counter(q[1] for q in r[3] if q[0]==k) for k in (8,9,10)]
    b=max(((c[0][m]+c[1][f]+c[2][m+f],m+f) for m in c[0] for f in c[1] if m+f in c[2]),default=(0,top(r,10)));return b[1]
SIX={1969:(57681,414225),1970:(58721,419418)}
MOVE={(1969,26,3664):'61055',(1970,26,3706):'61055'};DROP={(1969,54,746),(1969,27,700)}  # page headings taken for a line
for y,L in placed.items():
    dup={n for (yy,*_),n in MOVE.items() if yy==y};L=[(c,n) for c,n in L if n not in dup and (y,c[1],c[2]) not in DROP and n not in('73103','73104','73105','73106','73107','73108','45059')]+[(c,MOVE[y,c[1],c[2]]) for c in C if (y,c[1],c[2]) in MOVE]
    by=collections.defaultdict(list);tot={};used=set()
    for c,n in L:
        r=row(c);used.add((c[1],c[2]))
        if n[0]=='T': tot[n[1:]]=r
        else: by[n[:2]].append([n,1.0,r])
    parts=[]
    for s in SIX[y]:
        hit=[r for r in rows[PDF[y]] if best3(r)==s];print(y,s,[(h[0],h[1]) for h in hit]);parts.append(hit)
    if all(parts):
        m=lambda h:[collections.Counter(q[1] for r in h for q in r[3] if q[0]==c).most_common(1)[0][0] for c in range(13)]
        a,b=map(m,parts);print(a,b);t=parts[1][0];tot['23']=[t[0],t[1],t[2],[[c,p+q,v] for c,(p,q) in enumerate(zip(a,b)) for v in ('s1','s2','s3')]]
    for a,rs in sorted(by.items()): link.append({'pdf':PDF[y],'year':y,'lang':'F','arr':a,'total':tot.get(a),'rows':rs})
    rest=[row(c) for c in C if c[0]==y and (c[1],c[2]) not in used];link.append({'pdf':PDF[y],'year':y,'lang':'F','arr':None,'rows':[[None,0,r] for r in rest if (best3(r) or 0)>20]})
    print(y,'totals',len(tot),'of 43; missing',sorted(set(by)-set(tot)),'left',len(rest))
E=json.load(open(A+'early-named.json',encoding='utf-8'))
import os
if os.path.exists('hand/cand-typed.pkl'):
    at=collections.defaultdict(list)
    for c in pickle.load(open('hand/cand-typed.pkl','rb')): at[c[0],c[1]].append(c)
    def more(y,r):
        c=min(at.get((y,r[0]),()),key=lambda c:abs(c[4]-r[1]),default=None)
        if c is None or abs(c[4]-r[1])>.006: return 0
        got=[q for q in r[3] if q[2]!='g']
        same=sum(bool(o) and any(q[0]==k and q[1]==o[0][0] for q in got) for k,o in enumerate(c[3]))
        if same<6: return 0  # another line
        r[3]=got
        for k,o in enumerate(c[3]):
            for v,q in o:
                w=4-round((q-o[0][1])/1.5)
                if w>0: r[3]+=[[k,int(v),'g']]*w
        return 1
    n=collections.Counter()
    for f in E:
        for r in [x[2] for x in f['rows']]+([f['total']] if f.get('total') else []): n[f['year'],more(f['year'],r)]+=1
    for k,rs in R.items():
        y={'1966_01':1966,'1967_01':1967,'1968_01':1968}.get(k[-11:-4])
        if y:
            for r in rs: more(y,r)
    print('typed lines read a second time',dict(n))
json.dump(E+link,open(A+'all-link.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
R.update(rows);json.dump({k:v for k,v in R.items() if k[-11:-4] in('1966_01','1967_01','1968_01','1969_01','1971_02')},open(A+'early-rows.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
