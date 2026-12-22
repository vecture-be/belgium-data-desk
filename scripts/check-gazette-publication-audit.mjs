import {readFileSync} from 'node:fs';
import {reconcileGazettePublication} from '../lib/gazette-publication-evidence.mjs';
const path=process.argv[2];
if (!path) throw new Error('Provide the bounded audit JSON file');
const raw=readFileSync(path);
if (raw.length>65536) throw new Error('Audit metadata exceeds budget');
const rows=JSON.parse(raw);
const expected=new Map([['56K1243','2026005724'],['56K1378','2026003986'],['56K1240','2026007479']]);
if (!Array.isArray(rows) || rows.length!==expected.size) throw new Error('Unexpected control count');
let failures=0;
for (const row of rows) {
  const reference=row?.dossier?.reference;
  const numac=expected.get(reference);
  if (!numac) throw new Error('Unexpected or duplicate control identity');
  expected.delete(reference);
  if (row.error) {
    const stage=['summary_fetch','summary_parse','article_fetch','article_parse'].includes(row.stage)?row.stage:'unknown';
    const error=typeof row.error==='string' && /^[A-Za-z_]{1,80}$/.test(row.error)?row.error:'unclassified_error';
    console.log(JSON.stringify({reference,stage,error}));failures++;continue;
  }
  const result=reconcileGazettePublication(row.dossier,row.evidence);
  const hashesValid=['article','summary'].every(k=>/^[a-f0-9]{64}$/.test(row.hashes?.[k]||''));
  const valid=hashesValid && result.publication?.numac===numac &&
    (reference==='56K1243' ? result.dateSwapObserved===true && result.status==='publication_observed_chamber_disagreement' :
      result.status==='publication_observed');
  if (!valid) failures++;
  console.log(JSON.stringify({reference,valid,status:result.status,reason:result.reason,
    publication:result.publication,discrepancies:result.discrepancies,hashes:hashesValid?row.hashes:null}));
}
if (failures) {console.error('Gazette source replay incomplete: '+failures+' controls failed');process.exitCode=1;}
else console.log('Gazette live replay: all 3 controls corroborated');
