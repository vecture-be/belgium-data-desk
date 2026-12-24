// Freshness and trust checks shared by the harvest, the browser and tests.
import { contentMismatch } from "./content-mismatch-v1.mjs";
import { LICENSE_FAMILY_NOTE, normalizeLicense } from "./dataset-licence-v1.mjs";
/* ---------- freshness ---------- */
const DAY=86400000;
const FREQ_DAYS={"1MIN":1,"5MIN":1,"15MIN":1,"HOURLY":2,CONT:2,REAL_TIME:2,DAILY:3,WEEKLY:10,BIWEEKLY:20,MONTHLY:45,BIMONTHLY:75,QUARTERLY:120,ANNUAL_2:240,ANNUAL_3:300,ANNUAL:430,BIENNIAL:800,TRIENNIAL:1200,QUADRENNIAL:1600,QUINQUENNIAL:2000,DECENNIAL:3800};
/** "2020" or "2015–2019" when the record covers a period that ended before this year (declared period, else one year in the title). */
export function finishedPeriod(item,now=Date.now()){
  const thisYear=new Date(now).getUTCFullYear(),yr=v=>{const m=String(v||"").match(/^(\d{4})/);return m?Number(m[1]):null};
  const p=item?.period||item?.temporal;
  if(p&&(p.start||p.end)){const s=yr(p.start),e=yr(p.end);return e&&e<thisYear?(s&&s<e?s+"–"+e:String(e)):null}
  const ys=[...new Set((String(item?.title||"").match(/\b(?:19|20)\d{2}\b/g)||[]).map(Number))];
  if(ys.length===1&&ys[0]<thisYear&&!/\b(?:19|20)\d{2}\s*[-–]\s*(now|present|heden|nu)\b|\b(since|sinds|vanaf|depuis)\b/i.test(item.title))return String(ys[0]);
  return null;
}
export function freshness(item,now=Date.now()){
  const modified=Date.parse(item.dataProcessedAt||item.updatedAt||"");
  const age=Number.isFinite(modified)?Math.max(0,Math.floor((now-modified)/DAY)):null;
  const freq=String(item.frequency||"").toUpperCase();
  if(freq==="NEVER"||freq==="NOT_PLANNED")return{state:"static",ageDays:age,note:"Publisher says it will not be updated."};
  const expected=FREQ_DAYS[freq];
  // A file about a finished period ("… 2020", period ending last year) is complete, not stale: an old date is expected.
  const done=finishedPeriod(item,now);
  if(!expected&&done)return{state:"static",ageDays:age,note:"Covers "+done+", a finished period, so no updates are expected."};
  if(age==null)return{state:"unknown",ageDays:null,note:"No modification date in the catalogue record."};
  if(expected)return age<=expected?{state:"current",ageDays:age,note:"Updated within its declared "+freq.toLowerCase().replace(/_/g," ")+" cycle (metadata date)."}:{state:"stale",ageDays:age,note:"Declared "+freq.toLowerCase().replace(/_/g," ")+", but the catalogue record last changed "+(age===0?"today.":age===1?"1 day ago.":age+" days ago.")};
  if(age>1095)return{state:"old",ageDays:age,note:"No update cycle declared; last modified over 3 years ago (metadata date)."};
  return{state:"dated",ageDays:age,note:"No update cycle stated. The catalogue record last changed "+(age===0?"today.":age===1?"1 day ago.":age+" days ago.")};
}

/* ---------- trust checks ("receipts") ---------- */
// Each check is pass | warn | fail | unknown with a one-line evidence string. No single score hides an unknown.
export function trustChecks(item,{health={},now=Date.now()}={}){
  const dists=item.distributions||[],lic=item.licenseFamily&&item.licenseFamily!=="unknown"?{...normalizeLicense(item.licenseUri||item.license),family:item.licenseFamily}:normalizeLicense(item.licenseUri||item.license),fr=freshness(item,now),pr=item.probe;
  const probed=dists.filter(d=>health[d.url]),okLinks=probed.filter(d=>health[d.url].ok),mism=probed.filter(d=>health[d.url].formatMatch===false);
  const checks=[],wrong=contentMismatch(item.id,item.fields);
  if(wrong)checks.push({id:"content",label:"Content matches the title",status:"fail",detail:wrong});
  checks.push({id:"source",label:"Official source",status:item.officialUrl&&/^https?:/.test(item.officialUrl)?"pass":"warn",detail:item.officialUrl?"Landing page published by "+(item.provider||"the publisher")+".":"No landing page in the record."});
  checks.push({id:"licence",label:"Licence",status:lic.family==="open"||lic.family==="open-sharealike"?"pass":lic.family==="unknown"?"fail":"warn",detail:lic.label?lic.label+". "+(["cc0","odc-pddl","no-conditions"].includes(lic.id)?"Public domain: reuse allowed, no attribution required.":LICENSE_FAMILY_NOTE[lic.family])+(item.licenseSays?" On the publisher's page ("+item.licenseChecked+"): "+item.licenseSays:""):LICENSE_FAMILY_NOTE.unknown});
  checks.push({id:"freshness",label:"Freshness",status:{current:"pass",static:"pass",dated:"unknown",unknown:"unknown",old:"warn",stale:"warn"}[fr.state],detail:fr.note});
  // The catalogue ships a compact per-record probe summary (scripts/apply-link-health.mjs); per-URL health is only available offline.
  if(!probed.length&&pr&&pr.n){
    checks.push({id:"access",label:"Link works",status:pr.ok===pr.n?"pass":pr.ok?"warn":"fail",detail:pr.ok+" of "+pr.n+" checked links answered on "+pr.at+"."});
    // only links whose content was compared with the declared format say anything about it
    if(pr.mm||pr.matched||pr.matched===undefined&&pr.ok)checks.push({id:"format",label:"Format is what it says",status:pr.mm?"warn":"pass",detail:pr.mm?pr.mm+" file(s) did not look like their declared format.":"Downloaded bytes matched the declared format."});
  }else if(!probed.length)checks.push({id:"access",label:"Link works",status:"unknown",detail:dists.length?"Not link-checked yet.":"No download or service link."});
  else checks.push({id:"access",label:"Link works",status:okLinks.length===probed.length?"pass":okLinks.length?"warn":"fail",detail:okLinks.length+" of "+probed.length+" checked file links answered."});
  if(probed.length)checks.push({id:"format",label:"Format is what it says",status:mism.length?"warn":"pass",detail:mism.length?mism.length+" file(s) did not look like their declared format.":"Downloaded bytes match the declared format."});
  checks.push({id:"contact",label:"Who to ask",status:item.contactEmail||item.contactUrl?"pass":"warn",detail:item.contactEmail||item.contactUrl?"Publisher contact is published.":"No publisher contact in the record."});
  checks.push({id:"structure",label:"Columns known",status:(item.fields||[]).length?"pass":"unknown",detail:(item.fields||[]).length?(item.fields.length)+(item.fieldsObserved?" columns, read from the data itself.":" publisher-declared fields."):(item.distributions||[]).some(d=>/csv|tsv|json|xlsx?|parquet|geojson/i.test(Array.isArray(d)?d[1]:d?.format||""))?"Not declared; the browser profiler reads them from the file.":"Not declared, and there is no table file to read them from (map service, document or metadata only)."});
  return checks;
}
const PROBLEM={content:"the columns do not match the title",licence:"no licence is stated",freshness:"it may be out of date",access:"a link did not answer",format:"a file is not the format it claims",source:"no publisher page is given"};
const GOOD={licence:"the licence allows reuse",freshness:"it is up to date for its cycle",access:"the link works",format:"the format is right",structure:"the columns are known"};
const OPEN={freshness:"how current it is",access:"whether the link works",structure:"which columns it has"};
const listed=a=>a.length<2?a.join(""):a.slice(0,-1).join(", ")+" and "+a.at(-1);
/** One plain verdict from the checks. It says how much is known about a dataset, never that its figures are correct. */
export function trustVerdict(checks){
  const by=Object.fromEntries(checks.map(c=>[c.id,c])),is=(id,s)=>by[id]?.status===s,ids=(m,s)=>Object.keys(m).filter(id=>s.includes(by[id]?.status));
  const problems=ids(PROBLEM,["fail","warn"]).map(id=>id==="licence"&&is("licence","warn")?"the licence has conditions":id==="access"&&is("access","fail")?"no checked link answered":PROBLEM[id]),good=ids(GOOD,["pass"]).map(id=>GOOD[id]),open=ids(OPEN,["unknown"]).map(id=>OPEN[id]);
  const level=is("content","fail")||is("access","fail")||is("format","warn")||is("licence","fail")?"check":problems.length||open.length>1?"partly":"known";
  const label={known:"Well documented",partly:"Partly documented",check:"Check before you use it"}[level],cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
  return{level,label,text:[problems.length?cap(listed(problems))+".":"",good.length?cap(listed(good))+".":"",open.length?"Not known: "+listed(open)+".":""].filter(Boolean).join(" ")};
}
export function summarizeChecks(checks){
  const n=s=>checks.filter(c=>c.status===s).length;
  return{pass:n("pass"),warn:n("warn"),fail:n("fail"),unknown:n("unknown"),total:checks.length};
}

