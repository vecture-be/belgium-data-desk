// Browser and server share exactly the same logical CSV/TSV record semantics.
const DEFAULT_SAMPLE_ROWS=8,DEFAULT_INFER_ROWS=250;
const clean=v=>String(v??"").trim();
function firstLogicalLine(text){
  let quoted=false,out="";
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'){
      if(quoted&&text[i+1]==='"'){out+='""';i++;continue}
      quoted=!quoted;out+=ch;continue;
    }
    if(!quoted&&(ch==="\n"||ch==="\r"))break;
    out+=ch;
  }
  return out;
}
function countOutsideQuotes(line,delimiter){
  let q=false,n=0;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(ch==='"'){if(q&&line[i+1]==='"'){i++;continue}q=!q}
    else if(!q&&ch===delimiter)n++;
  }return n;
}
export function detectDelimiter(text,{url="",format=""}={}){
  if(/\.tsv(?:$|[?#])/i.test(url)||/\btsv\b|tab[- ]?separated/i.test(format))return"\t";
  const line=firstLogicalLine(String(text||"")),candidates=[",",";","\t","|"].map(x=>[x,countOutsideQuotes(line,x)]);
  candidates.sort((a,b)=>b[1]-a[1]);return candidates[0][1]>0?candidates[0][0]:",";
}
// Reserve real names before allocating synthetic names, so a,a,a_2
// cannot produce two a_2 keys. Preserve the original header for evidence.
function uniqueHeaders(raw){
  const bases=raw.map((v,i)=>clean(v)||"column_"+(i+1)),reserved=new Set(bases),used=new Set();
  return bases.map(base=>{
    let name=base,n=2;
    if(used.has(name)){do{name=base+"_"+n++}while(used.has(name)||reserved.has(name))}
    used.add(name);return name;
  });
}
function numericList(v){
  const s=clean(v);return s.length<=512&&s.includes(";")&&/^[+-]?\d+(?:[.,]\d+)?(?:\s*;\s*[+-]?\d+(?:[.,]\d+)?)+$/.test(s);
}
function valueType(v){
  const s=clean(v);if(!s)return null;
  if(/^(?:true|false|yes|no|ja|nee)$/i.test(s))return"boolean";
  if(/^[+-]?\d+$/.test(s))return"integer";
  if(/^[+-]?(?:\d+[.,]\d+|\d{1,3}(?:[ .]\d{3})+(?:,\d+)?)$/.test(s))return"number";
  if(/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s))return s.length>10?"datetime":"date";
  return"string";
}
// A strong data-shaped first record is not a verified header. Do not silently
// consume it or invent field semantics. Deliberately conservative: legitimate
// year-only/time-series headers and numeric column labels remain supported.
export function suspectDataHeader(values){
  const cells=(values||[]).map(clean).filter(Boolean);
  if(cells.length<5)return false;
  const kinds=cells.map(valueType);
  return kinds.filter(k=>k==="integer").length>=1 &&
    kinds.includes("number") && kinds.some(k=>k==="date"||k==="datetime") &&
    kinds.filter(k=>k!=="string").length>=3 && kinds.includes("string");
}

// These parameters explicitly restrict an API result set, independent of
// whether every byte of its HTTP body was read. Do not infer this from a
// generic file URL containing "count" in a filename or arbitrary parameter.
export function limitedDistribution(url){
  try{
    const u=new URL(url),q=new Map([...u.searchParams].map(([k,v])=>[k.toLowerCase(),v]));
    const integer=k=>q.has(k)&&/^\d+$/.test(q.get(k));
    const wfs=(q.get("service")||"").toLowerCase()==="wfs"||
      (q.get("request")||"").toLowerCase()==="getfeature"||/\/wfs\/?$/i.test(u.pathname);
    if(wfs&&(integer("count")||integer("maxfeatures")||integer("startindex")||
      ["bbox","filter","cql_filter","featureid","resourceid","propertyname","resulttype"].some(k=>q.has(k))))return true;
    return integer("$top")||integer("$skip")||
      (/\/collections\/[^/]+\/items\/?$/i.test(u.pathname)&&(integer("limit")||integer("offset")));
  }catch{return false}
}

// A count-only WFS request returns metadata rather than feature rows.
export function isFeatureCountRequest(url){
  try{
    const q=new Map([...new URL(url).searchParams].map(([k,v])=>[k.toLowerCase(),v.toLowerCase()]));
    return q.get("request")==="getfeature"&&q.get("resulttype")==="hits";
  }catch{return false}
}

function mergeType(a,b){
  if(!a)return b;if(!b||a===b)return a;
  if((a==="integer"&&b==="number")||(a==="number"&&b==="integer"))return"number";
  if((a==="date"&&b==="datetime")||(a==="datetime"&&b==="date"))return"datetime";
  return"string";
}
// onRow(values, headers) is called for every data row (after the header), e.g. by scripts/dataset-card.mjs for column statistics.
// push(text) may be called with consecutive pieces of a file (a streamed download); finish() ends the last row.
export function createDelimitedAccumulator(delimiter,options){return accumulator(delimiter,options)}
function accumulator(delimiter,{sampleRows=DEFAULT_SAMPLE_ROWS,inferRows=DEFAULT_INFER_ROWS,onRow=null,onHeader=null,headerMode="present"}={}){
  let cell="",row=[],state="start",skipLF=false,headers=null,rawHeaders=null,rowCount=0,nonEmptyRows=0,malformed=0,widthErrors=0,quoteErrors=0,recordBad=false,recordStarted=false,partialTail=false,headerSuspect=false;
  const samples=[],types=[],multiValueRows=[];
  const badQuote=()=>{recordBad=true;quoteErrors++};
  const finishRow=()=>{
    const values=[...row,cell],blank=!recordStarted&&!values.some(v=>clean(v));
    row=[];cell="";state="start";recordStarted=false;
    const bad=recordBad;recordBad=false;
    if(blank&&!bad)return;
    nonEmptyRows++;
    if(bad){malformed++;return}
    if(!headers){
      // A malformed first nonblank record is not a license to promote a
      // later data record to the header.
      if(malformed){malformed++;return}
      if(headerMode==="raw"){
        // Positional inspection, not schema inference: preserve the first
        // logical record exactly, whether it contains names or observations.
        headers=values.map((_,i)=>"field_"+(i+1));rawHeaders=[];if(onHeader)onHeader(headers,rawHeaders);
      }else{
        if(suspectDataHeader(values)){headerSuspect=true;malformed++;return}
        rawHeaders=values;headers=uniqueHeaders(values);if(onHeader)onHeader(headers,rawHeaders);return;
      }
    }
    if(values.length!==headers.length){malformed++;widthErrors++;return}
    rowCount++;
    if(onRow)onRow(values,headers);
    if(inferRows>0)values.forEach((v,i)=>{if(numericList(v))multiValueRows[i]=(multiValueRows[i]||0)+1});
    if(rowCount<=inferRows)values.forEach((v,i)=>types[i]=mergeType(types[i],valueType(v)));
    if(samples.length<sampleRows)samples.push(Object.fromEntries(headers.map((h,i)=>[h,values[i]])));
  };
  const push=text=>{
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(skipLF){skipLF=false;if(ch==="\n")continue}
      if(state==="quoted"){
        if(ch==='"')state="afterQuote";else cell+=ch;
        continue;
      }
      if(state==="afterQuote"&&ch==='"'){cell+='"';state="quoted";continue}
      if(ch===delimiter){row.push(cell);cell="";state="start";recordStarted=true;continue}
      if(ch==="\r"||ch==="\n"){finishRow();if(ch==="\r")skipLF=true;continue}
      if(state==="afterQuote"){badQuote();state="plain";cell+=ch;continue}
      if(ch==='"'&&state==="start"){state="quoted";recordStarted=true;continue}
      if(ch==='"')badQuote();
      cell+=ch;state="plain";
    }
  };
  const finish=({complete=true}={})=>{
    if(cell||row.length||recordStarted||state!=="start"){
      if(!complete){partialTail=true}
      else if(state==="quoted"){badQuote();malformed++}
      else finishRow();
    }
    return{headers:headers||[],originalHeaders:rawHeaders||[],rowCount,samples,types:(headers||[]).map((_,i)=>multiValueRows[i]?"string":types[i]||"string"),multiValueRows:(headers||[]).map((_,i)=>multiValueRows[i]||0),nonEmptyRows,
      malformedRows:malformed,widthErrors,quoteErrors,partialTail,headerSuspect};
  };
  return{push,finish};
}
export function parseDelimitedText(text,{delimiter=detectDelimiter(text),sampleRows=DEFAULT_SAMPLE_ROWS,inferRows=DEFAULT_INFER_ROWS,onRow=null,complete=true,headerMode="present"}={}){
  const a=accumulator(delimiter,{sampleRows,inferRows,onRow,headerMode});a.push(String(text||""));return{delimiter,...a.finish({complete})};
}
