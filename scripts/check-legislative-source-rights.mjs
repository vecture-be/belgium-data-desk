import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Scope-level legal eligibility, not authenticated edition activation.
export const operations = Object.freeze(['ingestion','persistent_storage','indexing','transformation','commercial_redistribution','historical_retention']);
const policyHosts = {
  "walloon.publications.metadata": [
    "www.parlement-wallonie.be",
    "www.odwb.be"
  ],
  "walloon.events.metadata": [
    "www.parlement-wallonie.be"
  ],
  "walloon.committees.metadata": [
    "www.parlement-wallonie.be"
  ],
  "flemish.parliament.api.metadata": [
    "www.vlaamsparlement.be"
  ],
  "flemish.codex.api.text": [
    "codex.opendata.api.vlaanderen.be",
    "www.vlaanderen.be"
  ],
  "federal.chamber.dossier.metadata": [
    "www.dekamer.be",
    "data.dekamer.be"
  ],
  "federal.chamber.official.acts": [
    "www.dekamer.be"
  ],
  "federal.gazette.publication.metadata": [
    "belgiumlex.be"
  ],
  "federal.justel.consolidated.text": [
    "belgiumlex.be"
  ],
  "federal.senate.dossier.metadata": [
    "senate.be"
  ],
  "pfwb.committees.events.metadata": [
    "www.pfwb.be"
  ],
  "pdg.documents.metadata": [
    "pdg.be"
  ],
  "brussels.weblex.metadata": [
    "belgiumlex.be"
  ],
  "wallonia.wallex.text": [
    "wallex.wallonie.be"
  ],
  "eu.cellar.metadata": [
    "op.europa.eu"
  ],
  "eu.eurlex.editorial.text": [
    "eur-lex.europa.eu"
  ],
  "federal.gazette.article475.files": [
    "belgiumlex.be"
  ],
  "eu.eurlex.legal.documents": [
    "eur-lex.europa.eu"
  ]
};
const statutoryUrls = new Set([
 "https://www.ejustice.just.fgov.be/eli/loi/2002/12/24/2002021488/justel",
 "https://www.ejustice.just.fgov.be/eli/loi/2016/05/04/2016009236/justel",
 "https://www.ejustice.just.fgov.be/eli/arrete/2025/11/06/2025008782/justel",
 'https://refli.be/nl/lex/2014011298','https://refli.be/fr/lex/2002021488',
 'https://refli.be/fr/lex/2016009236','https://refli.be/nl/lex/2025008782',
 'https://eur-lex.europa.eu/eli/dir/2019/1024/oj/eng',
 'https://codex.vlaanderen.be/PrintDocument.ashx?H1109616=&id=1030009',
 'https://codex.vlaanderen.be/PrintDocument.ashx?id=1027579'
]);
const additionalUrls = new Set(['https://codex.vlaanderen.be/','https://n-lex.europa.eu/n-lex/info/info-be/index?lang=fr']);
const bases = ['statutory_reuse','statutory_exception','explicit_licence','publisher_terms','unresolved'];
const requirements = new Set(['scope_and_fields','source_update_date','publisher_credit','integrity','release_date_if_available','no_endorsement','published_conditions_checked','no_authenticity_claim','official_act_classification','lawful_transport','item_exception_review','preserve_origin','direct_policy_recheck','licence_notice','changes_indicated','article475_scope']);
const unresolved = new Set(['legislative_body_reuse_regime_scope','database_reuse_scope_unverified','api_specific_reuse_confirmation','institution_scope_review']);
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const nonblank = s => typeof s === 'string' && s.trim().length > 0;
const uniqueStrings = a => Array.isArray(a) && a.every(nonblank) && new Set(a).size === a.length;
const require = (ok,message) => {if(!ok) throw Error(message);};
const keys = (v,expected) => v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).sort().join(',')===expected.slice().sort().join(',');
const permittedLink=(url,id)=>{
 try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!u.port&&
 (policyHosts[id].includes(u.hostname)||statutoryUrls.has(url)||additionalUrls.has(url));}catch{return false;}
};
export function reviewInventory(data,asOf){
 require(validDate(asOf),'Invalid as-of date');
 require(keys(data,['schemaVersion','reviewedOn','records'])&&data.schemaVersion===2&&validDate(data.reviewedOn)&&data.reviewedOn<=asOf&&Array.isArray(data.records),'Invalid inventory');
 const seen=new Set(),report=[];
 for(const row of data.records){
  require(keys(row,['id','publisher','scope','policyStatus','licence','evidence','conditions','blockers','exclusions','legalBasis','accessStatus','requirements','operationRequirements']),'Invalid row shape');
  const {id,legalBasis,policyStatus,licence,evidence,blockers,accessStatus,operationRequirements}=row;
  require(Object.hasOwn(policyHosts,id)&&!seen.has(id),'Unknown or duplicate scope: '+id);seen.add(id);
  require(nonblank(row.publisher)&&nonblank(row.scope)&&bases.includes(legalBasis)&&['documented','unverified','blocked'].includes(accessStatus),'Invalid scope/basis/access: '+id);
  const known=legalBasis!=='unresolved';
  require(policyStatus===(known?'conditional':'unresolved'),'Inconsistent policy status: '+id);
  require(['explicit_licence','publisher_terms'].includes(legalBasis)?nonblank(licence):licence===null,'Licence/basis mismatch: '+id);
  require(uniqueStrings(row.conditions)&&uniqueStrings(row.exclusions)&&row.exclusions.length>0&&row.exclusions.includes('unnecessary personal data'),'Missing exclusions: '+id);
  require(uniqueStrings(blockers)&&blockers.every(b=>unresolved.has(b))&&(known?blockers.length===0:blockers.length>0),'Invalid legal blockers: '+id);
  require(uniqueStrings(row.requirements)&&row.requirements.every(q=>requirements.has(q))&&keys(operationRequirements,operations),'Invalid operation requirements: '+id);
  for(const op of operations){
   const req=operationRequirements[op];
   require(uniqueStrings(req)&&req.every(q=>requirements.has(q))&&row.requirements.every(q=>req.includes(q)),'Invalid operation requirements: '+id+'/'+op);
   require(op==='ingestion'||!req.includes('lawful_transport'),'Transport condition on non-acquisition: '+id);
   if(known)require(req.includes('scope_and_fields'),'Missing scope and privacy evidence requirement: '+id+'/'+op);
  }
  if(known&&accessStatus!=='documented')require(operationRequirements.ingestion.includes('lawful_transport'),'Missing transport requirement: '+id);
  require(Array.isArray(evidence)&&evidence.length>0,'Missing evidence: '+id);
  const urls=new Set();let stale=false;
  for(const e of evidence){
   require(keys(e,['url','observedOn','summary','publishedOn','observationMethod'])&&
   ['direct_page','direct_page_and_prior_ci','indexed_official_excerpt'].includes(e.observationMethod)&&permittedLink(e.url,id)&&!urls.has(e.url)&&nonblank(e.summary)&&validDate(e.observedOn)&&e.observedOn<=data.reviewedOn&&
   (e.publishedOn===null||(validDate(e.publishedOn)&&e.publishedOn<=e.observedOn)),'Invalid evidence: '+id);
   urls.add(e.url);stale ||= (Date.parse(asOf)-Date.parse(e.observedOn))/86400000>90;
  }
  require(policyHosts[id].every(host=>[...urls].some(url=>new URL(url).hostname===host)),'Missing source evidence host: '+id);
  if(legalBasis.startsWith('statutory_')) require([...urls].some(url=>statutoryUrls.has(url)&&!url.includes('/dir/')),'Missing applicable national statutory evidence: '+id);
  if(evidence.some(e=>e.observationMethod==='indexed_official_excerpt'))require(operations.every(op=>operationRequirements[op].includes('direct_policy_recheck')),'Indexed policy requires direct verification: '+id);
  const operationEligibility=Object.fromEntries(operations.map(op=>[op,{
    legalEligibility:known?'eligible_within_scope':'unresolved',requirements:operationRequirements[op],
    legalBlockers:[...blockers],accessGate:op==='ingestion'?accessStatus:'not_applicable'
  }]));
  report.push({id,publisher:row.publisher,scope:row.scope,policyStatus,legalBasis,licence,
    conditions:row.conditions,exclusions:row.exclusions,evidence,policyReviewStale:stale,
    legalBlockers:[...blockers],accessStatus,operationEligibility,
    privateRetention:known?'eligible_within_scope':'hold_unresolved_rights',
    publicRedistribution:known?'eligible_within_scope':'hold_unresolved_rights',
    internalActivation:'separate_edition_release_gate'});
 }
 require(Object.keys(policyHosts).every(id=>seen.has(id)),'Missing required scope');
 return report.sort((a,b)=>a.id.localeCompare(b.id,'en'));
}

// Verified requirements are caller assertions, not a substitute for an authenticated
// evidence/edition ledger. This is a policy assessment, not an activation capability.
export function evaluateOperation(report,id,operation,verifiedRequirements=[]){
 require(operations.includes(operation)&&uniqueStrings(verifiedRequirements)&&verifiedRequirements.every(q=>requirements.has(q)),'Invalid operation/requirements');
 const row=report.find(r=>r.id===id);require(row,'Unknown source scope');
 const entry=row.operationEligibility[operation];
 const missing=entry.requirements.filter(q=>!verifiedRequirements.includes(q));
 const blocked=entry.accessGate==='blocked';
 return {id,operation,legalEligibility:entry.legalEligibility,missingRequirements:missing,
   legalBlockers:[...entry.legalBlockers],accessBlocked:blocked,
   eligibleForOperation:entry.legalEligibility==='eligible_within_scope'&&!blocked&&missing.length===0,
   activationApproved:false,policyReviewStale:row.policyReviewStale};
}
const raw=readFileSync(new URL('../research/legislation/source-rights/inventory-v1.json',import.meta.url));
const data=JSON.parse(raw);
function selfTest(){
 const date=data.reviewedOn,report=reviewInventory(data,date);
 const row=id=>report.find(r=>r.id===id);
 assert.equal(report.length,18);
 assert.equal(row('eu.cellar.metadata').licence,'CC0-1.0');
 assert.equal(row('federal.gazette.article475.files').licence,null);
 assert.equal(row('federal.gazette.article475.files').legalBasis,'statutory_reuse');
 assert.equal(row('federal.chamber.official.acts').legalBasis,'statutory_exception');
 assert.equal(row('federal.chamber.dossier.metadata').legalBasis,'unresolved');
 assert.equal(row('flemish.codex.api.text').legalBasis,'statutory_reuse');
 assert.equal(row('federal.justel.consolidated.text').legalBasis,'statutory_reuse');
 assert.equal(row('wallonia.wallex.text').legalBasis,'publisher_terms');
 assert.equal(report.filter(r=>r.legalBasis!=='unresolved').length,13);
 assert.equal(report.filter(r=>r.legalBasis==='unresolved').length,5);
 for(const op of operations){
  assert(evaluateOperation(report,'eu.cellar.metadata',op,['scope_and_fields']).eligibleForOperation);
  assert(!evaluateOperation(report,'eu.cellar.metadata',op).eligibleForOperation);
  assert(!evaluateOperation(report,'federal.chamber.dossier.metadata',op,[...requirements]).eligibleForOperation);
  assert(!evaluateOperation(report,'walloon.publications.metadata',op,[...requirements].filter(q=>q!=='source_update_date')).eligibleForOperation);
  assert(!evaluateOperation(report,'eu.eurlex.legal.documents',op,[...requirements].filter(q=>q!=='direct_policy_recheck')).eligibleForOperation);
  assert(!evaluateOperation(report,'federal.gazette.article475.files',op,[...requirements].filter(q=>q!=='article475_scope')).eligibleForOperation);
  assert(!evaluateOperation(report,'federal.chamber.official.acts',op,[...requirements].filter(q=>q!=='official_act_classification')).eligibleForOperation);
 }
 assert(!evaluateOperation(report,'wallonia.wallex.text','ingestion',[...requirements].filter(q=>q!=='lawful_transport')).eligibleForOperation);
 assert(evaluateOperation(report,'wallonia.wallex.text','historical_retention',[...requirements].filter(q=>q!=='lawful_transport')).eligibleForOperation);
 assert(!evaluateOperation(report,'federal.senate.dossier.metadata','ingestion',[...requirements]).eligibleForOperation);
 assert(!evaluateOperation(report,'eu.cellar.metadata','persistent_storage',['scope_and_fields']).activationApproved);
 assert(reviewInventory(data,'2027-04-01').every(r=>r.policyReviewStale));
 assert.deepEqual(reviewInventory({...data,records:[...data.records].reverse()},date),report);
 assert.throws(()=>evaluateOperation(report,'unknown','ingestion',[]));
 assert.throws(()=>evaluateOperation(report,'eu.cellar.metadata','unknown',[]));
 const mutations=[
  x=>x.records.pop(),x=>x.records.push(x.records[0]),x=>x.records[0].id='unknown',
  x=>x.records[0].policyStatus='approved',x=>x.records[0].licence=null,
  x=>x.records[0].exclusions=[],x=>x.records[0].blockers.push('operator_approval_required'),
  x=>x.records[0].evidence=[],x=>x.records[0].evidence[0].url='http://example.com',
  x=>x.records[0].evidence[0].url='https://user:pass@example.com',
  x=>x.records[0].evidence[0].observedOn='2026-12-12',
  x=>x.records[0].evidence[0].publishedOn='2026-02-30',
  x=>x.records[0].operatorApproval=true,x=>x.records[0].evidence[0].url='https://op.europa.eu/en/web/cellar/legal-notice',
  x=>x.records[0].evidence.splice(1,1),x=>x.records[0].evidence[0].observationMethod='assumed',
  x=>x.records[0].operationRequirements.ingestion=[],
  x=>x.records[0].operationRequirements.indexing.push('lawful_transport'),
  x=>x.records.find(r=>r.id==='eu.eurlex.editorial.text').operationRequirements.ingestion=['scope_and_fields'],
  x=>x.records.find(r=>r.id==='federal.gazette.article475.files').licence='invented licence'
 ];
 for(const mutate of mutations){const sample=structuredClone(data);mutate(sample);assert.throws(()=>reviewInventory(sample,date));}
 assert.throws(()=>reviewInventory(data,'2026-12-10'));
 console.log('Source-rights operation matrix self-tests passed');
}
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else{
 let asOf=new Date().toISOString().slice(0,10);
 if(args.length===2&&args[0]==='--as-of')asOf=args[1];
 else if(args.length)throw Error('Usage: --self-test | --as-of YYYY-MM-DD');
 const records=reviewInventory(data,asOf);
 console.log(JSON.stringify({schemaVersion:2,asOf,reviewedOn:data.reviewedOn,
 inventorySha256:createHash('sha256').update(raw).digest('hex'),
 scopeCount:records.length,conditionalPolicyCount:records.filter(r=>r.legalBasis!=='unresolved').length,
 unresolvedPolicyCount:records.filter(r=>r.legalBasis==='unresolved').length,
 activationApprovedCount:0,records},null,2));
}
