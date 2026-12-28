// Reviewed official monthly aggregates; no arbitrary URL, file path or SQL.
import {defineTool} from "../lib/tool-contract.mjs";
import {areaName,statisticalArea} from "./statistical-area.mjs";
const ROOT="/structured-data/bankruptcy/";
export const BANKRUPTCY_ID="national:NodeID4027";
const MAX_RAW=512*1024,MAX_B64=128*1024,MAX_REQUEST_MONTHS=600;
const LEVELS=["country","region","province","district","municipality"];
const METHOD_URL="https://statbel.fgov.be/en/news/march-2025-1055-bankruptcies";
const JOB_LOSS_VIEW="https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view=43e0ab32-28b0-4aa0-8a9a-b34ea766f509";
const MEASURE_NOTE="Statbel estimates job losses of salaried employers (employers paying themselves a salary); the legacy source column MS_COUNTOF_SELF_EMPLOYED_WORKERS must not be interpreted as a count of all self-employed workers. Statbel changed the estimation method in the March 2025 release, so employment-loss figures from older publication vintages are not interchangeable. Total job losses include full-time, part-time and estimated salaried-employer losses.";
const DEFINITIONS={bankruptcies:"Number of bankruptcies",full_time_workers:"Losses of full-time jobs",part_time_workers:"Losses of part-time jobs",estimated_salaried_employer_losses:"Estimated job losses of salaried employers",workers_total:"Total job losses, including estimated salaried-employer losses"};
const METHOD={note:MEASURE_NOTE,source:METHOD_URL,job_loss_table:JOB_LOSS_VIEW,
  legacy_alias:{self_employed_workers:"estimated_salaried_employer_losses (historical output alias, no longer emitted; do not add twice)"},
  canonical_job_loss_components:["full_time_workers","part_time_workers","estimated_salaried_employer_losses"],
  total_field:"workers_total",alias_fields:{self_employed_workers:"estimated_salaried_employer_losses"}};
const SECTOR_NAMES={"?":"activity unknown",A:"agriculture, forestry and fishing",B:"mining and quarrying",C:"manufacturing",D:"electricity, gas and steam",E:"water supply, sewerage and waste",F:"construction",G:"wholesale and retail trade, vehicle repair",H:"transport and storage",I:"accommodation and food service",J:"information and communication",K:"finance and insurance",L:"real estate",M:"professional, scientific and technical activities",N:"administrative and support services",O:"public administration and defence",P:"education",Q:"health and social work",R:"arts, entertainment and recreation",S:"other services",T:"households as employers",U:"extraterritorial organisations"};
const SECTORS=["ALL","?",..."ABCDEFGHIJKLMNOPQRSTU"];
const index=m=>{
  if(typeof m!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m))return null;
  const [y,n]=m.split("-").map(Number);return(y-2005)*12+n-1;
};
const month=i=>String(2005+Math.floor(i/12)).padStart(4,"0")+"-"+String(((i%12)+12)%12+1).padStart(2,"0");
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
export async function decodeBankruptcyArea(b64,meta,maxMonth){
  if(typeof b64!=="string"||b64.length>MAX_B64||!Number.isInteger(meta.raw_bytes)||meta.raw_bytes<2||meta.raw_bytes>MAX_RAW||!Number.isInteger(meta.rows)||meta.rows<1||meta.rows>(maxMonth+1)*SECTORS.length)throw Error("Invalid area payload bounds");
  const compressed=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const raw=new Uint8Array(meta.raw_bytes);let n=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      if(n+value.byteLength>raw.length){await reader.cancel();throw Error("Area payload exceeds reviewed size")}
      raw.set(value,n);n+=value.byteLength;
    }
  }finally{reader.releaseLock()}
  if(n!==raw.length||hex(await crypto.subtle.digest("SHA-256",raw))!==meta.sha256)throw Error("Area integrity check failed");
  const rows=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
  if(!Array.isArray(rows)||rows.length!==meta.rows)throw Error("Area row count mismatch");
  let previous=-1;
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==7||row.some(v=>!Number.isSafeInteger(v)||v<0)||row[0]>maxMonth||row[1]>=SECTORS.length||row[2]===0||row[3]+row[4]+row[5]!==row[6])throw Error("Invalid reviewed aggregate");
    const key=row[0]*SECTORS.length+row[1];if(key<=previous)throw Error("Duplicate or unsorted aggregate");previous=key;
  }
  return rows;
}
export async function bankruptcyEvidence(assets,id){
  if(id!==BANKRUPTCY_ID)return null;
  const m=await assets.json(ROOT+"manifest.json");if(m?.dataset_id!==id)return null;
  return {tool:"bankruptcy_statistics",snapshot_version:m.version,inspected_on:m.inspected_on,first_month:m.first_month,last_month:m.last_month,
    source_facts:m.facts,aggregate_keys:m.aggregate_keys,geography_identifiers:Object.keys(m.areas).length,
    geography_levels:m.levels,nace_sections:m.sectors,measures:m.measures,distributions:m.sources,source_comparison:m.comparison,
    revision_policy:m.revision_policy,anchor_url:m.anchor_url,measure_definitions:DEFINITIONS,methodology:METHOD,
    note:"Both reviewed distributions have identical fact keys and five measures. Immutable snapshot, not a live check. Recent monthly figures may be revised; absent combinations are not zero."};
}
// Use the very same integrity-checked decoder and exact selection as the
// analytical tool. A missing monthly fact is not evidence of zero events.
export async function reviewedBankruptcyObservation(assets,args){
  try{
    const r=await tool.run(null,args,{assets});
    if(r.error)return {status:"observation_not_established",reason:r.error};
    return {status:r.rows.length?(r.missing_months.length?"partial_monthly_coverage":"complete_monthly_coverage"):"no_matching_observations",
      geography_level:r.geography_level,area:r.area,nace_section:r.nace_section,month_from:r.month_from,month_to:r.month_to,
      observed_months:r.rows.map(x=>x.month),missing_months:r.missing_months,outside_snapshot_months:r.outside_snapshot_months,missing_within_snapshot:r.missing_within_snapshot,source_coverage_status:r.coverage_status,
      snapshot_version:r.provenance.version,inspected_on:r.provenance.inspected_on,area_sha256:r.provenance.area_sha256,
      note:"Published monthly fact keys in the reviewed snapshot. No zero inferred from missing months; no historical boundary harmonisation or rate denominator. Recent figures may be revised."};
  }catch{return {status:"snapshot_unavailable"}}
}
const tool=defineTool({
  name:"bankruptcy_statistics",
  title:"Belgian bankruptcy and job-loss statistics — reviewed monthly release",
  description:"Query Statbel's reviewed monthly bankruptcy and associated job-loss counts from January 2005 through the latest reviewed reference month (see get_dataset for actual coverage). Both official XLSX and ZIP editions agree on all source fact keys and five measures. Select one geography level (Belgium, region, province, arrondissement or municipality), a five-digit REFNIS code for subnational queries, and ALL or one NACE Rev.2 section A–U or ? (unknown). Returns exact monthly aggregates of published counts, missing months and both distribution hashes. Job-loss estimates include salaried employers, not all self-employed workers; methodology changed in the March 2025 publication. Does not count all business closures, calculate rates, infer zero from absent facts, or splice pre/post-merger municipalities. Current snapshot is immutable; Statbel revises recent months. For later releases check official source.",
  inputSchema:{type:"object",properties:{
    geography_level:{type:"string",enum:LEVELS,description:"Select exactly one geography level; default country."},
    area:{type:"string",pattern:"^[0-9]{5}$",description:"Exact five-digit REFNIS code for chosen level, e.g. 44000 district or 44021 municipality Gent; 01000 country."},
    nace_section:{type:"string",enum:SECTORS,description:"ALL (default) or one NACE Rev.2 section A–U, ? for unknown; no cross-section summation."},
    month_from:{type:"string",pattern:"^\\d{4}-(0[1-9]|1[0-2])$",description:"First month inclusive YYYY-MM, default first observed national month."},
    month_to:{type:"string",pattern:"^\\d{4}-(0[1-9]|1[0-2])$",description:"Last month inclusive YYYY-MM, default last observed national month."}
  },additionalProperties:false},
  source:{publisher:"Statbel",licence:"CC BY (publisher catalogue)",url:"https://statbel.fgov.be/en/open-data/monthly-evolution-bankruptcies-according-nace"},
  hosts:[],maxRequests:0,
  async run(client,args,{assets}){
    const m=await assets.json(ROOT+"manifest.json");
    if(m?.dataset_id!==BANKRUPTCY_ID||m.codec!=="gzip-json-v1")return{error:"Reviewed bankruptcy snapshot unavailable."};
    const sector=args.nace_section??"ALL";let level=args.geography_level??null,requestedArea=args.area??null,resolved=null;
    if(level&&!LEVELS.includes(level))return{error:"geography_level must be country, region, province, district or municipality."};
    if(typeof requestedArea==="string"&&requestedArea.trim()&&!/^\d{5}$/.test(requestedArea)){
      resolved=await statisticalArea(assets,requestedArea,level);if(resolved.error)return{error:resolved.error};
      level=resolved.level;requestedArea=resolved.code;
    }else if(requestedArea&&!level){
      // one code can name only one level in this table; a municipality without any published fact is still a municipality
      const levels=LEVELS.filter(l=>Object.hasOwn(m.areas,l+":"+requestedArea));level=levels.length===1?levels[0]:levels.length?null:"municipality";
      if(!level)return{error:"The code "+requestedArea+" exists at several levels ("+levels.join(", ")+"): give geography_level."};
    }
    level??="country";if(level==="country")requestedArea??="01000";
    let area=requestedArea;
    if(!LEVELS.includes(level)||typeof area!=="string"||!/^\d{5}$/.test(area))return{error:"Give area for geography_level '"+level+"': a name such as 'Gent' or a five-digit REFNIS code."};
    if(!SECTORS.includes(sector))return{error:"Choose ALL or one valid NACE section."};
    const first=index(args.month_from??m.first_month),last=index(args.month_to??m.last_month),min=index(m.first_month),max=index(m.last_month);
    if(min===null||max===null||min<0||max<min)return{error:"Reviewed bankruptcy snapshot has invalid reference-month bounds."};
    if(first===null||last===null||first>last)return{error:"Choose a valid inclusive month range in YYYY-MM order. Reviewed coverage: "+m.first_month+" to "+m.last_month+"."};
    if(last<min||first>max)return{error:"The requested months do not intersect the reviewed snapshot ("+m.first_month+" to "+m.last_month+"). No observations outside that range are available."};
    if(last-first+1>MAX_REQUEST_MONTHS)return{error:"Choose at most "+MAX_REQUEST_MONTHS+" months per request; the reviewed snapshot covers "+m.first_month+" to "+m.last_month+"."};
    const placeIndex=level==="municipality"?await assets.json("/statbel/places-v1.json"):null;
    const successor=placeIndex?.meta?.mergers_2025?.[area]?.to;
    if(!Object.hasOwn(m.areas,level+":"+area)&&successor&&Object.hasOwn(m.areas,level+":"+successor))area=successor;
    const meta=Object.hasOwn(m.areas,level+":"+area)?m.areas[level+":"+area]:null;
    const place=placeIndex?.places&&Object.hasOwn(placeIndex.places,area)?placeIndex.places[area]:null;
    if(!meta&&!place)return{error:"No matching geography identifier at this level in the reviewed snapshot. For municipality identifiers, use belgian_statistics; no historical boundary mapping is inferred."};
    const filename=level+"-"+area.slice(0,2)+".json";
    let records=[];
    if(meta){
      if(meta.file!==filename)return{error:"Reviewed geography index is inconsistent."};
      const shard=await assets.json(ROOT+filename);
      try{records=await decodeBankruptcyArea(shard?.[area],meta,max)}catch{return{error:"Reviewed bankruptcy aggregate could not be verified; no counts returned."}}
    }
    const selected=new Map(records.filter(r=>r[1]===SECTORS.indexOf(sector)&&r[0]>=first&&r[0]<=last).map(r=>[r[0],r]));
    const rows=[],missing_months=[],outside_snapshot_months=[],missing_within_snapshot=[];
    for(let i=first;i<=last;i++){
      if(i<min||i>max){outside_snapshot_months.push(month(i));missing_months.push(month(i));continue}
      const r=selected.get(i);
      if(!r){missing_within_snapshot.push(month(i));missing_months.push(month(i));continue}
      rows.push({month:month(i),bankruptcies:r[2],full_time_workers:r[3],part_time_workers:r[4],estimated_salaried_employer_losses:r[5],workers_total:r[6]});
    }
    const anchors=level==="country"&&sector==="ALL"?m.anchors.filter(a=>index(a.month)>=first&&index(a.month)<=last):[];
    const retrievedOn=new Date().toISOString().slice(0,10),snapshotAgeDays=Math.round((Date.parse(retrievedOn)-Date.parse(m.inspected_on))/86400000);
    // Only the pinned reviewed edition has the ALL-sector district additivity proof.
    // Keep source omissions visible and never infer zero for months outside the snapshot.
    const additivityVerified=level==="municipality"&&!!place&&sector==="ALL"&&m.aggregate_sha256==="2f33f8649209e48ec7078587e7cc59cb485510bb0b86e5e85e49c00219429d20";
    const implied=additivityVerified?missing_within_snapshot:[];
    const latest=rows.at(-1);
    // comparisons use every published month of this selection's area and sector, also outside the requested period, and never fill a gap
    const every=new Map(records.filter(r=>r[1]===SECTORS.indexOf(sector)).map(r=>[r[0],r[2]])),li=latest?index(latest.month):null;
    const sum=(a,b)=>{let t=0;for(let i=a;i<=b;i++){if(!every.has(i))return null;t+=every.get(i)}return t};
    const n=v=>v.toLocaleString("en-US"),change=(now,then)=>then>=20?" ("+(now>=then?"+":"")+((now/then-1)*100).toFixed(1)+" %)":"";
    const some=(v,word,many=word+"s")=>n(v)+" "+(v===1?word:many),BANKR=v=>some(v,"bankruptcy","bankruptcies");
    const context=[],name=areaName(level,area,placeIndex?.places)||level+" "+area,what=(level==="country"?"":" in "+name)+(sector==="ALL"?"":", "+SECTOR_NAMES[sector]);
    if(li!==null){
      const before=sum(li-12,li-12),start=index(latest.month.slice(0,4)+"-01"),year=Number(latest.month.slice(0,4)),ytd=sum(start,li),ytdBefore=sum(start-12,li-12),twelve=sum(li-11,li),twelveBefore=sum(li-23,li-12);
      if(before!==null)context.push("A year earlier ("+month(li-12)+"): "+BANKR(before)+(change(latest.bankruptcies,before)?"; the latest month is"+change(latest.bankruptcies,before).replace(/[()]/g,"")+" against that":"")+".");
      if(ytd!==null&&ytdBefore!==null&&li>start)context.push("January to "+latest.month+": "+n(ytd)+" bankruptcies, against "+n(ytdBefore)+" in the same months of "+(year-1)+change(ytd,ytdBefore)+".");
      if(twelve!==null)context.push("Twelve months to "+latest.month+": "+n(twelve)+(twelveBefore!==null?", against "+n(twelveBefore)+" in the twelve months before"+change(twelve,twelveBefore):"")+".");
      else if(li>=11){
        // a gap used to leave the reader without any total; the published months are added up and the gap is named
        const have=[],gaps=[];for(let i=li-11;i<=li;i++)(every.has(i)?have:gaps).push(i);
        if(have.length>=6)context.push("Twelve months to "+latest.month+": "+BANKR(have.reduce((t,i)=>t+every.get(i),0))+" in the "+have.length+" months with a published figure ("+(gaps.length>3?gaps.length+" months have none":"none for "+gaps.map(month).join(", "))+", which is not proof of zero).");
      }
    }
    return{key_facts:[...(latest?[latest.month+what+": "+BANKR(latest.bankruptcies)+" and "+some(latest.workers_total,"associated job loss","associated job losses")+" (latest observed month in this selection; includes estimated salaried-employer losses)."]:[]),...context,
      rows.length+" monthly observation(s) in the reviewed snapshot for "+(level==="country"?"":name+", ")+level+" "+area+", NACE "+sector+".",
      ...(!meta?["This is a valid current municipality identifier, but no fact for it is represented in the reviewed snapshot."]:[]),
      ...(outside_snapshot_months.length?[outside_snapshot_months.length+" requested month(s) fall outside the reviewed snapshot ("+m.first_month+" to "+m.last_month+"); no observation or zero inferred."]:[]),
      ...(missing_within_snapshot.length?[missing_within_snapshot.length+" requested month(s) within the snapshot have no matching published fact; "+(additivityVerified?"zero bankruptcies implied by verified district additivity for this edition (not published zero rows).":"no zero inferred.")]:[]),
      ...(rows.length?["Job-loss components: full-time, part-time and estimated salaried-employer losses."]:[]),
      "Statbel revises the previous three months with each monthly publication. Reviewed snapshot inspected "+m.inspected_on+"; retrieved "+retrievedOn+". This is not a live publisher-file query."],
      geography_level:level,area,area_name:name,...(resolved?{area_requested:String(args.area).slice(0,80),...(resolved.note?{area_note:resolved.note}:{}),...(resolved.merged_from?{merged_from:resolved.merged_from}:{})}:{}),...(requestedArea!==area?{requested_area:requestedArea,area_resolution:{status:"current_successor",note:"Counts describe the successor municipality, not the former municipality alone."}}:{}),...(place?{current_municipality:{name_nl:place.nl,name_fr:place.fr,boundaries:"Municipality codes and boundaries as supplied in this Statbel bankruptcy snapshot; no independent historical boundary transformation."}}:{}),
      coverage_status:!meta?"valid_current_municipality_without_source_facts":rows.length?"observations_available":"no_matching_observations",
      nace_section:sector,month_from:month(first),month_to:month(last),rows,missing_months,outside_snapshot_months,missing_within_snapshot,...(additivityVerified?{implied_zero_months:implied,implied_zero_evidence:{method:"district additivity verified for ALL sectors combined in this pinned edition",measure:"bankruptcies",aggregate_sha256:m.aggregate_sha256}}:{}),partial_success:rows.length>0&&missing_months.length>0,
      observation_coverage:{requested_months:last-first+1,observed_months:rows.length,missing_within_snapshot:missing_within_snapshot.length,outside_snapshot:outside_snapshot_months.length,complete:missing_months.length===0,snapshot_from:m.first_month,snapshot_to:m.last_month},measure_definitions:DEFINITIONS,methodology:METHOD,
      ...(anchors.length?{publication_vintages:anchors}:{}),
      provenance:{source:"Statbel monthly bankruptcy statistics, both XLSX and ZIP",publisher:"Statbel",processed_by:"Belgium Data Desk",processing:"Aggregated and cross-checked official distributions",licence:m.licence,version:m.version,
        citation:"Statbel, monthly evolution of bankruptcies according to NACE, https://statbel.fgov.be/en/open-data/monthly-evolution-bankruptcies-according-nace; source snapshot inspected "+m.inspected_on+".",
        retrieved_on:retrievedOn,snapshot_age_days:Number.isFinite(snapshotAgeDays)&&snapshotAgeDays>=0?snapshotAgeDays:null,inspected_on:m.inspected_on,review_run:m.review_run,distributions:m.sources,aggregate_sha256:m.aggregate_sha256,...(meta?{area_sha256:meta.sha256}:{}),revision_policy:m.revision_policy,anchor_url:m.anchor_url},
      note:"Counts are bankruptcies, not all enterprise closures or a rate. Job-loss figures are the published associated losses, including estimated salaried-employer losses. Do not mix geographical levels or add ALL to its constituent sections. Municipality boundaries and codes are as supplied; no historic boundary harmonisation."};
  },
  examples:[
    {args:{month_from:"2026-10",month_to:"2026-10"},note:"How many bankruptcies and associated job losses in Belgium in October 2026?",replay:true},
    {args:{geography_level:"municipality",area:"44021",nace_section:"I",month_from:"2026-01",month_to:"2026-10"},note:"Monthly accommodation and food service bankruptcies in Gent."}
  ]
});

export default tool;
