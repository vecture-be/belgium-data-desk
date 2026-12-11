// Research-only source report binding, not a new index or legal-status inference.
import {createHash} from "node:crypto";
const scope="flemish_initiative_one_hop";
const paths=new Set(["basis-initiatief","parlementair-initiatief","is-basis-van/parlementair-initiatief","is-verslag-van/parlementair-initiatief","samenhang/parlementair-initiatief"]);
const fields=["session","number","sequence"];
const fail=m=>{throw Error("Flemish source binding: "+m);};
const id=x=>typeof x==="string"&&/^vlaams-parlement:(pi|schv):[1-9][0-9]{0,15}$/.test(x);
const native=x=>x.split(":")[2];
const node=x=>({institution:"be-flemish-parliament",kind:"initiative",nativeId:native(x)});
function source(e,key,role){
  const [,kind,n]=key.split(":");
  if(!e||e.url!=="https://ws.vlpar.be/e/opendata/"+kind+"/"+n||!(/^[a-f0-9]{64}$/.test(e.sha256??""))||!Number.isInteger(e.bytes)||e.bytes<=0||e.bytes>4*1024*1024||typeof e.observed_at!=="string"||!Number.isFinite(Date.parse(e.observed_at)))fail("invalid source evidence");
  return {url:e.url,sha256:e.sha256,observedAt:e.observed_at,role};
}
function reference(r){
  if(!r||typeof r!=="object"||Array.isArray(r)||fields.some(k=>r[k]!==null&&r[k]!==undefined&&typeof r[k]!=="string"))fail("invalid initiative reference");
  return r;
}
export function bindFlemishReport(lines){
  if(!Array.isArray(lines)||lines.length<3||lines.length>30)fail("invalid report count");
  const total=lines.at(-1), relation=lines.at(-2)?.relation_audit;
  if(total?.coverage!=="purposeful_sample_only"||total.failures!==0||total.sample_count!==lines.length-2||relation?.coverage!=="one_hop_sample_only"||relation.target_failures!==0||!Array.isArray(relation.fetched_targets)||relation.fetched_targets.length>12||!Array.isArray(relation.checks)||relation.checks.length>1000)fail("incomplete source audit");
  const roots=new Map(), targets=new Map(), occurrences=[];
  for(const entry of lines.slice(0,-2)){
    const r=entry.normalized;
    if(!id(r?.id)||roots.has(r.id)||r.reference_matches_page!==true||r.legal_force!=="not_established"||!Array.isArray(r.relations))fail("invalid root");
    const e=source(entry.evidence,r.id,"source_initiative");
    roots.set(r.id,{r,e});
    if(r.id.includes(":schv:")){
      if(r.relations.length)fail("written question cannot become initiative");
      continue;
    }
    reference(r.reference);targets.set(r.id,{ref:r.reference,e});
    for(const rel of r.relations){
      if(!id(rel.target_id)||!rel.target_id.includes(":pi:")||String(rel.target_native_id)!==native(rel.target_id)||!paths.has(rel.source_path)||rel.self_reference!==(r.id===rel.target_id)||!(rel.source_role===null||typeof rel.source_role==="string"))fail("invalid source link");
      reference(rel.reference);occurrences.push({from:r.id,rel});
    }
  }
  for(const t of relation.fetched_targets){
    const key="vlaams-parlement:pi:"+t.target_native_id;
    if(!id(key)||targets.has(key))fail("invalid or duplicate fetched target");
    targets.set(key,{ref:reference(t.reference),e:source(t.source,key,"target_initiative")});
  }
  const external=new Set(occurrences.filter(({from,rel})=>from!==rel.target_id&&!roots.has(rel.target_id)).map(x=>x.rel.target_id));
  if(external.size!==relation.distinct_external_targets||relation.target_fetches!==relation.fetched_targets.length||relation.unfetched_budget!==external.size-relation.target_fetches||relation.fetched_targets.some(t=>!external.has("vlaams-parlement:pi:"+t.target_native_id))||occurrences.length!==relation.checks.length)fail("source count disagreement");
  const claims=[];let selfMemberships=0;
  for(let i=0;i<occurrences.length;i++){
    const {from,rel}=occurrences[i], check=relation.checks[i], to=rel.target_id;
    if(check?.source_id!==from||check.target_id!==to||check.source_path!==rel.source_path||check.source_role!==rel.source_role)fail("link identity disagreement");
    if(from===to){
      if(check.state!=="self_membership_not_edge")fail("invalid self membership");
      selfMemberships++;continue;
    }
    const a=roots.get(from).e,b=targets.get(to);
    const compared=b?fields.filter(k=>rel.reference[k]!=null&&rel.reference[k]!==""&&b.ref[k]!=null&&b.ref[k]!==""):[];
    const disagreements=compared.filter(k=>rel.reference[k]!==b.ref[k]);
    const expected=!b?"not_checked_budget":disagreements.length?"reference_conflict":compared.length===3?"reference_confirmed":"identity_confirmed_partial_reference";
    if(check.state!==expected||b&&(JSON.stringify([...check.compared_fields??[]].sort())!==JSON.stringify([...compared].sort())||JSON.stringify([...check.disagreements??[]].sort())!==JSON.stringify([...disagreements].sort())))fail("link reference disagreement");
    const sources=b?[a,{...b.e,role:"target_initiative"}]:[a];
    const recordedAt=sources.reduce((x,y)=>Date.parse(x)>Date.parse(y.observedAt)?x:y.observedAt,a.observedAt);
    const observationId=createHash("sha256").update(JSON.stringify([from,to,rel.source_path,rel.source_role,sources])).digest("hex");
    claims.push({from:node(from),to:node(to),type:"publisher_links_initiative_to_initiative",state:expected==="reference_confirmed"?"corroborated":expected==="reference_conflict"?"contradicted":"unresolved",basis:rel.source_path,reason:expected,evidence:{scope,observationId,recordedAt,sources}});
  }
  return {claims,sourceCount:roots.size,distinctExternalTargets:external.size,selfMemberships,linkOccurrences:claims.length};
}
export function verifyFlemishBinding(facade,binding){
  const groups=new Map();
  for(const c of binding.claims){
    const list=groups.get(c.from.nativeId)??[];list.push(c);groups.set(c.from.nativeId,list);
  }
  for(const [nativeId,claims] of groups){
    const result=facade.relationships({node:{institution:"be-flemish-parliament",kind:"initiative",nativeId},direction:"out",scope,includeUnresolved:true,limit:100});
    if(result.truncated||result.total!==new Set(claims.map(c=>c.to.nativeId)).size)fail("graph membership disagreement");
    for(const c of claims){
      const match=result.relationships.find(e=>e.to.nativeId===c.to.nativeId);
      if(!match?.observations.some(o=>o.evidence.observationId===c.evidence.observationId&&o.state===c.state))fail("graph provenance disagreement");
      const reverse=facade.relationships({node:c.to,direction:"in",scope,observationId:c.evidence.observationId,includeUnresolved:true});
      if(!reverse.relationships.some(e=>e.id===match.id))fail("reverse membership disagreement");
    }
  }
  return {sourceCount:binding.sourceCount,distinctExternalTargets:binding.distinctExternalTargets,selfMemberships:binding.selfMemberships,linkOccurrences:binding.linkOccurrences};
}
