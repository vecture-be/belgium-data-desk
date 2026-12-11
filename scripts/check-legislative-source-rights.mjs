import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Research-only policy inventory. Not an approval, edition manifest, or runtime gate.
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
  ]
};
const expectedIds = Object.keys(policyHosts);
const blockerActions = {
  "source_update_date_unverified": "Obtain the publisher-defined source content update date; distinguish it from capture or portal processing time.",
  "exact_edition_scope_review": "Review the exact immutable edition and field scope against applicable terms.",
  "exact_collection_licence_review": "Check the precise ODWB collection declaration and exceptions with the publisher.",
  "exact_product_scope_review": "Bind the offered API product and fields to the applicable model licence.",
  "privacy_field_review": "Review intended fields for personal-data purpose, necessity and exclusions.",
  "applicable_licence_unverified": "Obtain the licence or source-specific reuse decision applying to this API.",
  "exact_versioned_product_scope_review": "Confirm coverage of versioned text, metadata and editorial additions under applicable terms.",
  "database_reuse_scope_unverified": "Establish permission for extracting and retaining the database, separate from individual official acts.",
  "xml_scope_distinct_from_beta": "Confirm rights and scope of FLWB XML specifically; do not rely on the beta API label.",
  "document_classification_review": "Classify each included document as an official act before using the exception.",
  "third_party_attachment_review": "Identify and exclude or clear third-party attachments and embedded works.",
  "source_transport_unresolved": "Verify permitted stable source access; failed requests are not evidence of absence.",
  "exact_corpus_scope_review": "Confirm rights for the exact corpus and derived fields rather than the general portal.",
  "machine_access_blocked": "Seek publisher-approved machine access; do not bypass denial.",
  "api_specific_reuse_confirmation": "Ask the publisher whether this API's metadata may be retained and redistributed commercially.",
  "publisher_terms_unverified": "Locate and review the applicable publisher terms or obtain written confirmation.",
  "pdf_access_unresolved": "Independently verify permitted access to the relevant official document evidence.",
  "institution_scope_review": "Distinguish institutional document scope, including separate Brussels bodies.",
  "item_exception_review": "Check item-level rights notices and exclude explicitly restricted material.",
  "machine_access_and_corpus_scope_review": "Confirm permitted access and the exact reusable corpus before an adapter or retention.",
  "exact_metadata_scope_review": "Bind actual RDF predicates and fields to the metadata-only reviewed scope.",
  "direct_policy_recheck": "Retrieve the current policy directly; indexed excerpt alone is insufficient for approval.",
  "third_party_exception_review": "Identify third-party and item-specific rights exceptions.",
  "policy_recheck_due": "Recheck official policies and update evidence observation date only after actual observation.",
  "operator_approval_required": "Record independent operator approval for private retention and separately for redistribution."
};
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const nonblank = s => typeof s === 'string' && s.trim().length > 0;
const uniqueStrings = a => Array.isArray(a) && a.every(nonblank) && new Set(a).size === a.length;
const require = (ok, message) => { if (!ok) throw new Error(message); };
const keys = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === names.slice().sort().join(',');
function officialLink(s, id) {
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && !u.port && policyHosts[id].includes(u.hostname); }
  catch { return false; }
}
export function reviewInventory(data, asOf) {
  require(validDate(asOf), 'Invalid as-of date');
  require(keys(data,['schemaVersion','reviewedOn','records']) && data.schemaVersion === 1 &&
    validDate(data.reviewedOn) && data.reviewedOn <= asOf && Array.isArray(data.records), 'Invalid inventory');
  const seen = new Set();
  const report = [];
  for (const row of data.records) {
    require(keys(row,['id','publisher','scope','policyStatus','licence','evidence','conditions','blockers','exclusions']), 'Invalid row shape');
    const {id, publisher, scope, policyStatus, licence, evidence, conditions, blockers, exclusions} = row;
    require(expectedIds.includes(id) && !seen.has(id), 'Unknown or duplicate scope: '+id);
    seen.add(id);
    require(nonblank(publisher) && nonblank(scope), 'Missing scope or publisher: '+id);
    require(['conditional','unresolved'].includes(policyStatus), 'Invalid policy status: '+id);
    require(policyStatus === 'conditional' ? nonblank(licence) : licence === null, 'Licence/status mismatch: '+id);
    require(uniqueStrings(conditions) && uniqueStrings(blockers) && blockers.length > 0 && blockers.every(b=>Object.hasOwn(blockerActions,b) && !['operator_approval_required','policy_recheck_due'].includes(b)) &&
      uniqueStrings(exclusions) && exclusions.length > 0, 'Missing conditions, blockers or exclusions: '+id);
    require(Array.isArray(evidence) && evidence.length > 0, 'Missing policy evidence: '+id);
    const urls = new Set();
    let stale = false;
    for (const e of evidence) {
      require(keys(e,['url','observedOn','summary','publishedOn','observationMethod']) &&
        ['direct_page','direct_page_and_prior_ci','indexed_official_excerpt'].includes(e.observationMethod) &&
        officialLink(e.url,id) && !urls.has(e.url) && nonblank(e.summary) &&
        validDate(e.observedOn) && e.observedOn <= data.reviewedOn &&
        (e.publishedOn === null || (validDate(e.publishedOn) && e.publishedOn <= e.observedOn)), 'Invalid evidence: '+id);
      urls.add(e.url);
      stale ||= (Date.parse(asOf)-Date.parse(e.observedOn))/86400000 > 90;
    }
    require(policyHosts[id].every(host=>[...urls].some(url=>new URL(url).hostname===host)), 'Missing required policy host: '+id);
    require(!evidence.some(e=>e.observationMethod==='indexed_official_excerpt') || blockers.includes('direct_policy_recheck'), 'Indexed evidence requires direct recheck: '+id);
    const pending = [...blockers,...(stale?['policy_recheck_due']:[]),'operator_approval_required'];
    report.push({id,publisher,scope,policyStatus,licence,conditions,exclusions,
      evidence:evidence.map(({url,observedOn,publishedOn,observationMethod})=>({url,observedOn,publishedOn,observationMethod})),policyReviewStale:stale,
      blockers:pending,reviewActions:pending.map(code=>({code,action:blockerActions[code]})),
      privateRetention:'hold',publicRedistribution:'hold'});
  }
  require(expectedIds.every(id=>seen.has(id)), 'Missing required scope');
  return report.sort((a,b)=>a.id.localeCompare(b.id,'en'));
}
const raw = readFileSync(new URL('../research/legislation/source-rights/inventory-v1.json',import.meta.url));
const data = JSON.parse(raw);
function selfTest() {
  const valid = () => structuredClone(data);
  const date = data.reviewedOn;
  const report = reviewInventory(data,date);
  assert.equal(report.length,expectedIds.length);
  assert(report.every(x=>x.privateRetention==='hold' && x.publicRedistribution==='hold'));
  assert.equal(report.find(x=>x.id==='eu.cellar.metadata').licence,'CC0-1.0');
  assert.equal(report.find(x=>x.id==='federal.chamber.dossier.metadata').policyStatus,'unresolved');
  assert.equal(report.find(x=>x.id==='wallonia.wallex.text').policyStatus,'conditional');
  assert(report.find(x=>x.id==='walloon.publications.metadata').blockers.includes('source_update_date_unverified'));
  assert(reviewInventory(data,'2027-04-01').every(x=>x.policyReviewStale && x.blockers.includes('policy_recheck_due')));
  assert.deepEqual(reviewInventory({...data,records:[...data.records].reverse()},date),report);
  assert(report.every(x=>x.blockers.length===x.reviewActions.length));
  assert.equal(report.find(x=>x.id==='eu.eurlex.editorial.text').evidence[0].observationMethod,'indexed_official_excerpt');
  const mutations = [
    x=>x.records.pop(), x=>x.records.push(x.records[0]), x=>x.records[0].id='unknown',
    x=>x.records[0].policyStatus='approved', x=>x.records[0].licence=null,
    x=>x.records[0].blockers=[], x=>x.records[0].exclusions=[],
    x=>x.records[0].conditions.push(x.records[0].conditions[0]),
    x=>x.records[0].evidence=[], x=>x.records[0].evidence[0].url='http://example.com',
    x=>x.records[0].evidence[0].url='https://user:pass@example.com',
    x=>x.records[0].evidence[0].observedOn='2026-12-11',
    x=>x.records[0].evidence[0].publishedOn='2026-02-30',
    x=>x.records[0].operatorApproval=true,
    x=>x.records[0].evidence[0].url='https://op.europa.eu/en/web/cellar/legal-notice',
    x=>x.records[0].evidence.pop(),
    x=>x.records[0].evidence[0].observationMethod='assumed',
    x=>x.records[0].blockers.push('invented_blocker'),
    x=>x.records[0].blockers.push('operator_approval_required'),
    x=>x.records.find(r=>r.id==='eu.eurlex.editorial.text').blockers=['third_party_exception_review']
  ];
  for (const mutate of mutations) { const sample=valid(); mutate(sample); assert.throws(()=>reviewInventory(sample,date)); }
  assert.throws(()=>reviewInventory(data,'2026-12-09'));
  assert.throws(()=>reviewInventory(data,'invalid'));
  console.log('Source-rights inventory self-tests passed: '+(mutations.length+12)+' checks');
}
const args=process.argv.slice(2);
if (args.length===1 && args[0]==='--self-test') selfTest();
else {
  let asOf=new Date().toISOString().slice(0,10);
  if (args.length===2 && args[0]==='--as-of') asOf=args[1];
  else if (args.length) throw new Error('Usage: --self-test | --as-of YYYY-MM-DD');
  const records=reviewInventory(data,asOf);
  console.log(JSON.stringify({schemaVersion:1,asOf,reviewedOn:data.reviewedOn,
    inventorySha256:createHash('sha256').update(raw).digest('hex'),
    scopeCount:records.length,conditionalPolicyCount:records.filter(x=>x.policyStatus==='conditional').length,
    unresolvedPolicyCount:records.filter(x=>x.policyStatus==='unresolved').length,
    activationApprovedCount:0,records},null,2));
}
