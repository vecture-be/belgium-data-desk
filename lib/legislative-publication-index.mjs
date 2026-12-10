// Independent, in-memory metadata index for reviewed parliamentary publications.
// Not a full-text legal search engine. No network or production integration.
const fold=value=>String(value??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
const tokens=value=>fold(value).match(/[\p{L}\p{N}]+/gu)??[];
export const publicationReferenceKey=value=>fold(value).trim().replace(/\s+/gu," ");
const compare=(a,b)=>a<b?-1:a>b?1:0;
const day=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

// Exact identity matches first; references can legitimately be ambiguous.
// The native ID is source-scoped, not a global ID across institutions.
export function buildPublicationIndex(records) {
  if(!Array.isArray(records))throw new TypeError("Expected publication records");
  const docs=new Map(), postings=new Map(), exactIds=new Map(), exactReferences=new Map();
  function add(map,key,id,weight=1){
    if(!key)return;
    const matches=map.get(key)??new Map();
    matches.set(id,Math.max(matches.get(id)??0,weight));map.set(key,matches);
  }
  for(const record of records){
    if(!record?.id||!record.jurisdiction||!record.kind||!day(record.sourceDate)||docs.has(record.id))throw new Error("Invalid or duplicate publication identity");
    const id=record.id;
    docs.set(id,record);
    add(exactIds,publicationReferenceKey(id),id);
    add(exactReferences,publicationReferenceKey(record.reference),id);
    for(const term of new Set(tokens(record.title)))add(postings,term,id,3);
    for(const term of new Set(tokens(record.sourceTypeLabel)))add(postings,term,id,1);
    for(const term of new Set(tokens(record.reference)))add(postings,term,id,2);
  }
  return {
    size:docs.size,
    search({query="",kind,jurisdiction,legislatureId,sessionId,sourceType,from,to,limit=20}={}){
      if(typeof query!=="string"||query.length>300||!Number.isInteger(limit)||limit<1||limit>50||
        (kind!==undefined&&typeof kind!=="string")||(jurisdiction!==undefined&&typeof jurisdiction!=="string")||
        [legislatureId,sessionId,sourceType].some(v=>v!==undefined&&(typeof v!=="string"||!v.trim()||v.length>100))||
        (from!==undefined&&!day(from))||(to!==undefined&&!day(to))||(from&&to&&from>to))throw new TypeError("Invalid publication query");
      const q=publicationReferenceKey(query);
      const words=[...new Set(tokens(q))];
      if(words.length>20)throw new RangeError("Too many query terms");
      if(!words.length&&q)return {match:"none",total:0,results:[]};
      const eligible=r=>(!kind||r.kind===kind)&&(!jurisdiction||r.jurisdiction===jurisdiction)&&
        (legislatureId===undefined||r.legislatureId===legislatureId)&&(sessionId===undefined||r.sessionId===sessionId)&&
        (sourceType===undefined||r.sourceType===sourceType)&&
        (!from||r.sourceDate>=from)&&(!to||r.sourceDate<=to);
      let scores=new Map(),match="metadata";
      if(exactIds.has(q)){scores=new Map(exactIds.get(q));match="exact_id";}
      else if(exactReferences.has(q)){scores=new Map(exactReferences.get(q));match="exact_reference";}
      else if(/^be:[a-z0-9:-]+$/u.test(q))return {match:"none",total:0,results:[]};
      else if(words.length){
        // AND semantics: never silently replace a requested topic by partial matches.
        const lists=words.map(w=>postings.get(w)??new Map()).sort((a,b)=>a.size-b.size);
        for(const [id,weight] of lists[0]){
          if(lists.every(p=>p.has(id)))scores.set(id,weight+lists.slice(1).reduce((sum,p)=>sum+p.get(id),0));
        }
      }else if(kind||jurisdiction||legislatureId!==undefined||sessionId!==undefined||sourceType!==undefined||from||to){
        match="filtered_browse";
        for(const id of docs.keys())scores.set(id,0);
      }else throw new TypeError("Provide a query or a filter");
      const hits=[...scores].filter(([id])=>eligible(docs.get(id))).sort(([a,x],[b,y])=>
        y-x||compare(docs.get(b).sourceDate,docs.get(a).sourceDate)||compare(a,b));
      return {match:hits.length?match:"none",total:hits.length,
        ...(match==="exact_reference"?{referenceAmbiguous:hits.length>1,referenceTotalBeforeFilters:scores.size}:{}),
        results:hits.slice(0,limit).map(([id])=>docs.get(id))};
    }
  };
}
