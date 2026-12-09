import { binaryPayloadKind, bufferedInitialChunks, encodingFor } from "./tabular-content-v1.mjs";
import { detectDelimiter, createDelimitedAccumulator, limitedDistribution } from "./tabular-records-v1.mjs";
import { relayIdForUrl } from "./dataset-relay-id-v1.mjs";
const fmt=v=>String(v??"").toLowerCase();
const clean=v=>String(v??"").trim();

export const isTabularDistribution=d=>{
  const format=fmt(d?.[1]),url=String(d?.[4]||"").toLowerCase(),name=fmt(d?.[0]);
  return /\b(?:csv|tsv)\b/.test(format+" "+name)||/file-type\/(?:csv|tsv)(?:$|[?#])/i.test(String(d?.[1]||""))||/\.(?:csv|tsv)(?:$|[?#])/i.test(url);
};
const distributionLanguage=d=>{
  const hay=fmt([d?.[0],d?.[4]].join(" "));
  const m=hay.match(/(?:^|[_\-/])(nl|fr|de|en)(?:[._\-/?]|$)/i);if(m)return m[1].toLowerCase();
  if(/nederlands|dutch/.test(hay))return"nl";if(/fran[cç]ais|french/.test(hay))return"fr";if(/deutsch|german/.test(hay))return"de";if(/english/.test(hay))return"en";
  return"";
};
const preferredLanguages=()=>{
  const browser=typeof navigator!=="undefined"?(navigator.languages||[navigator.language]).filter(Boolean).map(x=>String(x).toLowerCase().split("-")[0]):[];
  return [...new Set([...browser,"nl","fr","de","en"])];
};
export function tabularDistributionsForAsset(asset,{languages=preferredLanguages()}={}){
  const order=[...new Set((languages||[]).map(x=>String(x).toLowerCase().split("-")[0]))];
  return (asset?.distributions||[]).filter(isTabularDistribution).map((d,i)=>({d,i,rank:(()=>{const lang=distributionLanguage(d),n=order.indexOf(lang);return n<0?999:n})()})).sort((a,b)=>a.rank-b.rank||a.i-b.i).map(x=>x.d);
}
export function tabularDistributionForAsset(asset,options){
  return tabularDistributionsForAsset(asset,options)[0]||null;
}
const numericValue=v=>{
  const s=clean(v).replace(/\s/g,"");if(!s)return null;
  const n=Number(s.includes(",")&&!s.includes(".")?s.replace(",","."):s);
  return Number.isFinite(n)?n:null;
};
const profileValue=(p,value,maxDistinct)=>{
  const s=clean(value);if(!s){p.missing++;return}
  p.nonEmpty++;
  if(!p.capped){
    if(p.seen.has(s))p.duplicates++;
    else if(p.seen.size<maxDistinct)p.seen.add(s);
    else p.capped=true;
  }
  if(p.minText===null||s.localeCompare(p.minText)<0)p.minText=s;
  if(p.maxText===null||s.localeCompare(p.maxText)>0)p.maxText=s;
  const n=numericValue(s);if(n!==null){if(p.minNum===null||n<p.minNum)p.minNum=n;if(p.maxNum===null||n>p.maxNum)p.maxNum=n}
  if(/^\d{4}-\d{2}-\d{2}/.test(s)){if(p.minDate===null||s<p.minDate)p.minDate=s;if(p.maxDate===null||s>p.maxDate)p.maxDate=s}
};
function accumulator(delimiter,{sampleRows=25,inferRows=250,profileColumns=true,maxDistinctPerField=100000,businessKey=[],maxKeyDistinct=500000}={}){
  const profiles=[],keyState={seen:new Map,rows:0,completeRows:0,nullRows:0,duplicateRows:0,duplicateGroups:0,capped:false};
  let keyIndexes=[],keyMissingFields=[];
  const a=createDelimitedAccumulator(delimiter,{sampleRows,inferRows,onHeader(headers,raw){
    if(profileColumns)headers.forEach(()=>profiles.push({seen:new Set,nonEmpty:0,missing:0,duplicates:0,capped:false,minText:null,maxText:null,minNum:null,maxNum:null,minDate:null,maxDate:null}));
    keyIndexes=(businessKey||[]).map(name=>headers.indexOf(name));
    // A duplicated or renamed source header cannot establish a unique business key.
    keyMissingFields=(businessKey||[]).filter((name,i)=>keyIndexes[i]<0||raw.filter(x=>clean(x)===name).length!==1||raw[keyIndexes[i]]!==name);
  },onRow(values,headers){
    if(profileColumns)headers.forEach((_,i)=>profileValue(profiles[i],values[i],maxDistinctPerField));
    if(businessKey?.length&&!keyMissingFields.length){
      keyState.rows++;const parts=keyIndexes.map(i=>clean(values[i]));
      if(parts.some(v=>!v)){keyState.nullRows++;return}
      keyState.completeRows++;const key=JSON.stringify(parts),count=keyState.seen.get(key);
      if(count){keyState.seen.set(key,count+1);keyState.duplicateRows++;if(count===1)keyState.duplicateGroups++}
      else if(keyState.seen.size<maxKeyDistinct)keyState.seen.set(key,1);
      else keyState.capped=true;
    }
  }});
  return{push:a.push,finish({complete=true}={}){
    const parsed=a.finish({complete});
    const columnProfile=parsed.headers.map((name,i)=>{
      const x=profiles[i],type=parsed.types[i];if(!profileColumns||!x)return{name,type};
      const min=type==="integer"||type==="number"?x.minNum:type==="date"||type==="datetime"?x.minDate:x.minText,max=type==="integer"||type==="number"?x.maxNum:type==="date"||type==="datetime"?x.maxDate:x.maxText;
      return{name,type,nonEmpty:x.nonEmpty,missing:x.missing,unique:x.seen.size,uniqueKind:x.capped?"lower-bound":"exact",duplicates:x.duplicates,duplicateKind:x.capped?"lower-bound":"exact",min,max};
    });
    return{...parsed,columnProfile,businessKey:businessKey?.length?{fields:[...businessKey],missingFields:keyMissingFields,rows:keyState.rows,completeRows:keyState.completeRows,nullRows:keyState.nullRows,uniqueKeys:keyState.seen.size,duplicateRows:keyState.duplicateRows,duplicateGroups:keyState.duplicateGroups,capped:keyState.capped}:null};
  }};
}
const delimiterLabel=d=>d==="\t"?"tab":d===";"?"semicolon":d==="|"?"pipe":"comma";

export async function inspectTabularInBrowser(asset,{
  fetchImpl=fetch,maxBytes=64*1024*1024,maxRows=25,timeoutMs=45000,profileColumns=true,maxDistinctPerField=100000,businessKey=[],maxKeyDistinct=500000,proxyBytes=maxBytes
}={}){
  const d=tabularDistributionForAsset(asset);if(!d)throw new Error("No CSV/TSV distribution found.");
  const url=d[4],controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    let r,transport="direct";
    const headers={accept:"text/csv,text/tab-separated-values,text/plain;q=0.9,*/*;q=0.2",range:"bytes=0-"+(Math.max(1024,maxBytes)-1)};
    try{
      r=await fetchImpl(url,{headers,signal:controller.signal});
    }catch(e){
      if(e?.name==="AbortError")throw new Error("Browser inspection timed out.");
      transport="proxy";
      const relayId=await relayIdForUrl(url);
      const relayHeaders={...headers,range:"bytes=0-"+(Math.max(1024,proxyBytes)-1)};
      try{r=await fetchImpl("/api/dataset-file/"+relayId,{headers:relayHeaders,signal:controller.signal})}
      catch(proxyError){
        if(proxyError?.name==="AbortError")throw new Error("Browser inspection timed out.");
        const err=new Error("Publisher blocked the direct browser read and the safe proxy fallback was unavailable.");err.code="CORS_OR_NETWORK";throw err;
      }
    }
    if(!r.ok){
      const err=new Error((transport==="proxy"?"Catalogue relay":"Publisher")+" returned HTTP "+r.status+".");
      err.code=transport==="proxy"&&r.status===404?"RELAY_NOT_CATALOGUED":transport==="proxy"&&r.status===429?"RELAY_RATE_LIMITED":transport==="proxy"&&r.status===403?"RELAY_NOT_ALLOWED":"HTTP_ERROR";throw err;
    }
    if(!r.body)throw new Error("Publisher response has no readable body.");
    const contentRange=r.headers?.get?.("content-range")||"",partialResponse=r.status===206;
    const match=/^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange),rangeLength=match?Number(match[2])+1:null,rangeTotal=match&&match[3]!=="*"?Number(match[3]):null;
    const identity=!r.headers.get("content-encoding")||r.headers.get("content-encoding")==="identity";
    if(partialResponse&&(!match||!identity||Number(match[1])!==0||!Number.isSafeInteger(rangeLength)||rangeLength<1||rangeTotal!==null&&(!Number.isSafeInteger(rangeTotal)||rangeTotal<rangeLength))){
      await r.body.cancel().catch(()=>{});throw new Error("Publisher did not provide a verified initial byte range.");
    }
    const declared=identity?Number(r.headers?.get?.("content-length"))||null:null;
    const reportedBytes=rangeTotal??(partialResponse?null:Number(r.headers?.get?.("x-bdd-upstream-size"))||declared);
    const reader=r.body.getReader();let first=true,decoder=null,encoding="utf-8",delimiter=",",a=null,bytesRead=0,truncated=false;
    for await(const value of bufferedInitialChunks(reader,{minBytes:Math.min(4096,maxBytes)})){
      let chunk=value;
      if(bytesRead+chunk.length>maxBytes){
        const keep=Math.max(0,maxBytes-bytesRead);chunk=chunk.slice(0,keep);truncated=true;
      }
      bytesRead+=chunk.length;
      if(first){
        const kind=binaryPayloadKind(chunk);if(kind){await reader.cancel().catch(()=>{});throw new Error("Publisher returned "+kind+" instead of CSV/TSV; no rows were parsed.")}
        first=false;
        const e=encodingFor(chunk);encoding=e.encoding;decoder=new TextDecoder(encoding);chunk=chunk.slice(e.skip);
        const initial=decoder.decode(chunk,{stream:true});
        if(/^\s*<(?:!doctype|html)\b/i.test(initial)){await reader.cancel().catch(()=>{});throw new Error("Publisher returned HTML instead of CSV/TSV; no rows were parsed.")}
        delimiter=detectDelimiter(initial,{url,format:d[1]||""});a=accumulator(delimiter,{sampleRows:maxRows,profileColumns,maxDistinctPerField,businessKey,maxKeyDistinct});a.push(initial);
      }else a.push(decoder.decode(chunk,{stream:true}));
      if(truncated){await reader.cancel().catch(()=>{});break}
    }
    if(first)throw new Error("Publisher returned an empty file.");
    a.push(decoder.decode());
    const relayCeiling=transport==="proxy"?Number(r.headers?.get?.("x-bdd-range-bytes"))||0:0;
    const atRelayCeiling=!reportedBytes&&relayCeiling>0&&bytesRead>=relayCeiling;
    const bounded=truncated||atRelayCeiling||(partialResponse&&(rangeTotal===null||bytesRead<rangeTotal))||(reportedBytes!==null&&bytesRead<reportedBytes);
    if(partialResponse&&(bytesRead>rangeLength||!truncated&&!atRelayCeiling&&!(relayCeiling>0&&bytesRead>=relayCeiling)&&bytesRead!==rangeLength))
      throw new Error("Publisher response length disagrees with its byte range.");
    if(!partialResponse&&reportedBytes!==null&&bytesRead<reportedBytes&&!truncated&&!(relayCeiling>0&&bytesRead>=relayCeiling))
      throw new Error("Publisher response ended before its reported size.");
    const parsed=a.finish({complete:!bounded});
    if(parsed.headerSuspect)throw new Error("The first record appears to be data, not a header; analytical profile withheld pending publisher schema.");
    if(parsed.malformedRows||!parsed.headers.length)throw new Error("Malformed or incomplete delimited records; analytical profile withheld.");
    const sampleOnly=limitedDistribution(url),scopeBounded=bounded||sampleOnly;
    return{
      ...(sampleOnly?{distributionScope:"limited_api_sample",wholeResponseRead:!bounded}:{}),
      url,format:d[1]||"CSV",encoding,delimiter:delimiterLabel(delimiter),transport,
      bytesRead,reportedBytes,truncated:scopeBounded,rowCount:parsed.rowCount,rowCountKind:scopeBounded?"lower-bound":"exact",
      fields:parsed.columnProfile.map(f=>scopeBounded&&profileColumns?{...f,uniqueKind:"lower-bound",duplicateKind:"lower-bound"}:f),
      rows:parsed.samples,
      parseEvidence:{partialTailDiscarded:parsed.partialTail,...(parsed.headers.some((h,i)=>h!==parsed.originalHeaders[i])?{headerMapping:parsed.headers.map((name,i)=>({name,original:parsed.originalHeaders[i]}))}:{})},
      businessKey:parsed.businessKey?{...parsed.businessKey,exact:!scopeBounded&&!parsed.businessKey.capped&&!parsed.businessKey.missingFields.length}:null,
      contentType:r.headers?.get?.("content-type")||"",lastModified:r.headers?.get?.("last-modified")||null
    };
  }finally{clearTimeout(timer)}
}
