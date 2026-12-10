import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Research-only policy inventory. Not an approval, edition manifest, or runtime gate.
const expectedIds = ["walloon.publications.metadata","walloon.events.metadata","walloon.committees.metadata","flemish.parliament.api.metadata","flemish.codex.api.text","federal.chamber.dossier.metadata","federal.chamber.official.acts","federal.gazette.publication.metadata","federal.justel.consolidated.text","federal.senate.dossier.metadata","pfwb.committees.events.metadata","pdg.documents.metadata","brussels.weblex.metadata","wallonia.wallex.text","eu.cellar.metadata","eu.eurlex.editorial.text"];
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const nonblank = s => typeof s === 'string' && s.trim().length > 0;
const uniqueStrings = a => Array.isArray(a) && a.every(nonblank) && new Set(a).size === a.length;
const require = (ok, message) => { if (!ok) throw new Error(message); };
const keys = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === names.slice().sort().join(',');
function officialLink(s) {
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && !u.hash; }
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
    require(uniqueStrings(conditions) && uniqueStrings(blockers) && blockers.length > 0 &&
      uniqueStrings(exclusions) && exclusions.length > 0, 'Missing conditions, blockers or exclusions: '+id);
    require(Array.isArray(evidence) && evidence.length > 0, 'Missing policy evidence: '+id);
    const urls = new Set();
    let stale = false;
    for (const e of evidence) {
      require(keys(e,['url','observedOn','summary','publishedOn']) &&
        officialLink(e.url) && !urls.has(e.url) && nonblank(e.summary) &&
        validDate(e.observedOn) && e.observedOn <= data.reviewedOn &&
        (e.publishedOn === null || (validDate(e.publishedOn) && e.publishedOn <= e.observedOn)), 'Invalid evidence: '+id);
      urls.add(e.url);
      stale ||= (Date.parse(asOf)-Date.parse(e.observedOn))/86400000 > 90;
    }
    report.push({id,publisher,scope,policyStatus,licence,conditions,exclusions,
      evidenceUrls:[...urls],policyReviewStale:stale,
      blockers:[...blockers,...(stale?['policy_recheck_due']:[]),'operator_approval_required'],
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
  const mutations = [
    x=>x.records.pop(), x=>x.records.push(x.records[0]), x=>x.records[0].id='unknown',
    x=>x.records[0].policyStatus='approved', x=>x.records[0].licence=null,
    x=>x.records[0].blockers=[], x=>x.records[0].exclusions=[],
    x=>x.records[0].conditions.push(x.records[0].conditions[0]),
    x=>x.records[0].evidence=[], x=>x.records[0].evidence[0].url='http://example.com',
    x=>x.records[0].evidence[0].url='https://user:pass@example.com',
    x=>x.records[0].evidence[0].observedOn='2026-12-11',
    x=>x.records[0].evidence[0].publishedOn='2026-02-30',
    x=>x.records[0].operatorApproval=true
  ];
  for (const mutate of mutations) { const sample=valid(); mutate(sample); assert.throws(()=>reviewInventory(sample,date)); }
  assert.throws(()=>reviewInventory(data,'2026-12-09'));
  assert.throws(()=>reviewInventory(data,'invalid'));
  console.log('Source-rights inventory self-tests passed: '+(mutations.length+10)+' checks');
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
