// Classification tests: keep the existing row-difference engine, avoid duplicate version models.
import assert from 'node:assert/strict';
import {buildCards, loadProfiles, mergeFull} from './build-cards.mjs';
import {compareContent, mergeRuns} from './full-check.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {classifyVersionChange} from './version-intelligence.mjs';
import {buildChangeLog, correctHistoricalLog, feedEntries, renderReadme} from './change-log.mjs';
import {isCardShardFile,validWholeFileEvidence} from './validate-version-output.mjs';
import {idShard} from '../mcp-server.mjs';

const record={id:'national:belgian-population',title:'Population by municipality',publisher:'Statbel'};
const url='https://statbel.fgov.be/data.csv';
const old='2026-11-14T01:00:00Z',now='2026-11-20T01:00:00Z';
const base={ds:record.id,url,checkedAt:now,sha256:'abc123',profile:{profile_version:'2',rows:110,rows_exact:true,row_set:'set2',fingerprint:'schema1'}};
const change=(props={})=>({...base,change:{seen_at:now,rows:{before:100,after:110},distinct_rows_added:10,distinct_rows_removed:0,...props}});
const classify=c=>classifyVersionChange(c);
assert.equal(classify(change({coverage:[{column:'jaar',before:['2023','2024'],after:['2023','2025']}]})).kind,'append_with_period_extension');
assert.equal(classify(change()).kind,'append_only_observed');
assert.equal(classify(change({distinct_rows_removed:2})).kind,'rows_replaced_or_removed');
assert.equal(classify(change({columns_removed:['nis']})).kind,'potential_breaking_change');
assert.equal(classify(change({alerts:['rows_dropped']})).severity,'review');
assert.equal(classify(change({columns_added:['extra']})).kind,'schema_evolution');
assert.equal(classify(change({distinct_rows_added:undefined,distinct_rows_removed:undefined})).kind,'content_change_unresolved');
assert.equal(classify({...base,unchanged:true,row_order_unstable:true}).kind,'no_semantic_change');
assert.equal(classify({...base,change:{seen_at:old},unchanged:true}).kind,'unchanged');
assert.equal(classify(base).kind,'unassessed');
assert.equal(classify({...base,profile:{rows:10,rows_exact:false}}).kind,'not_observed');

const cards=buildCards([{...record,distributions:[{url,format:'CSV'}]}],new Map([[url,change()]]),new Map());
const card=cards.get(record.id);
assert.equal(card.id,record.id);
assert.equal(card.file.rows,110);
assert.equal(card.file.sha256,'abc123');
assert.equal(card.last_change_seen?.distinct_rows_added,10);
assert.equal(card.version_passport,undefined,'no duplicated passport in every static dataset card');
assert.equal(card.lineage,undefined,'no serialized synthetic dependency graph');
assert.equal(card.change_impact,undefined,'no redundant decision layer');
assert.deepEqual(
  ['summary.json',idShard(record.id)+'.json','aa.json','a.json','GG.json','zz.json','a1.json.old'].filter(isCardShardFile),
  [idShard(record.id)+'.json','aa.json'],
  'card release gate must discover actual two-hex-digit static card shards'
);
assert.equal(validWholeFileEvidence({rows_exact:true,rows:77,sha256:undefined}),true,'entire small CSV observed by probe is valid without a hash');
assert.equal(validWholeFileEvidence({rows_exact:true,rows:7,sha256:null}),true,'unknown fingerprint is not evidence of corruption');
assert.equal(validWholeFileEvidence({rows_exact:true,rows:0,sha256:'a'.repeat(32)}),true,'empty file with exact hash is valid');
assert.equal(validWholeFileEvidence({rows_exact:true,rows:-1}),false,'negative rows must be rejected');
assert.equal(validWholeFileEvidence({rows_exact:true,rows:7,sha256:'not-a-hash'}),false,'malformed claimed hash must be rejected');
console.log('change classification and lean card contracts: PASS');

assert.equal(classify({...base,profile:{...base.profile,profile_version:undefined}}).kind,'not_observed');

 // Withdraw only proven invalid comparisons, not all changes for a publisher.
 const invalid={id:'bad',url:'https://example.org/a.csv',title:'Invalid binary profile',publisher:'Same publisher',rows:{before:10,after:30},columns_added:['PK\u0003\u0004\u0000'],seen_at:now};
 const valid={id:'good',url:'https://example.org/b.csv',title:'Valid profile',publisher:'Same publisher',rows:{before:10,after:30},columns_added:['year'],seen_at:now};
 const validOtherFile={...valid,id:'bad',url:'https://example.org/c.csv'};
 const alerts=[{id:'bad',url:invalid.url,type:'columns_removed'},{id:'bad',url:invalid.url,type:'cadence_not_met'},{id:'good',url:valid.url,type:'rows_dropped'},{id:'bad',url:validOtherFile.url,type:'columns_removed'}];
 const log={run:{date:'2026-11-20',files_changed:3,alerts:4},changed:[invalid,valid,validOtherFile],alerts};
 const corrected=correctHistoricalLog(log);
 assert.deepEqual(corrected.changed,[valid,validOtherFile]);
 assert.deepEqual(corrected.alerts,alerts.slice(1));
 assert.equal(corrected.run.original_files_changed,3);
 assert.equal(corrected.run.files_changed,2);
 assert.equal(corrected.run.withdrawn_comparisons,1);
 assert.equal(corrected.correction.withdrawn_changes[0].id,'bad');
 assert.equal(corrected.correction.withdrawn_changes[0].rows,undefined);
 assert.equal(correctHistoricalLog(corrected),corrected);
 assert.deepEqual(feedEntries([log]),feedEntries([corrected]));
 assert.equal(log.changed.length,3,'original in-memory report is untouched');
 const run=buildChangeLog([change(),{...change(),url:'https://example.org/partial.csv',profile:{...base.profile,rows_exact:false}},{...change(),url:'https://example.org/stale.csv',unchanged:true},{...change(),url:'https://example.org/failed.csv',last_error:'timeout'},{...change(),url:'https://example.org/binary.csv',change:{...invalid}},{...change(),url:'https://example.org/old.csv',checkedAt:'2026-11-21T01:00:00Z'}],{since:old,date:now});
 assert.equal(run.run.files_changed,1);
 assert.equal(run.run.files_profiled,4);
 assert.equal(run.changed[0].url,url);

 // An old success, an intervening network failure and an invalid file read
 // are not interchangeable. The rejection stays until a later valid read.
 const success={...base,checkedAt:old,profile:{...base.profile,fingerprint_version:'2'}};
 const rejection={url,checkedAt:now,error:'non-delimited payload: zip/xlsx'};
 const failed={url,checkedAt:'2026-11-21T00:00:00Z',error:'timeout'};
 const newer={...success,checkedAt:'2026-11-22T00:00:00Z'};
 const map=r=>new Map([[url,r]]);
 const merged=mergeRuns(map(rejection),[map(success),map(failed)],{now:Date.parse('2026-11-22')});
 assert.equal(merged.get(url).error,rejection.error);
 assert.equal(merged.get(url).last_error,'timeout');
 assert.equal(mergeRuns(merged,[map(newer)],{now:Date.parse('2026-11-23')}).get(url).profile.rows,110);
 assert.equal(mergeFull(map(rejection),map({...success,last_attempt:failed.checkedAt,last_error:'timeout'})).has(url),false);
 assert.equal(mergeFull(map(rejection),map(newer)).get(url),newer);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'profile-order-'));
 try{
   const file=path.join(tmp,'profiles.jsonl');
   fs.writeFileSync(file,[rejection,success].map(x=>JSON.stringify(x)).join('\n'));
   assert.equal(loadProfiles(file).has(url),false);
   assert.equal(loadProfiles(file,{includeRejected:true}).get(url).error,rejection.error);
   fs.appendFileSync(file,'\n'+JSON.stringify(newer));
   assert.equal(loadProfiles(file).get(url).checkedAt,newer.checkedAt);
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
 assert.equal(compareContent(success,{...success,profile:{...success.profile,profile_version:'1'}}),'unknown');
 assert.equal(compareContent(success,{...success,profile:{...success.profile,rows_exact:false}}),null);
 assert.equal(compareContent(success,{...success,error:'non-delimited payload: zip/xlsx'}),null);
 assert.equal(compareContent(newer,success),'same');
