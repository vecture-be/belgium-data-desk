import assert from "node:assert/strict";
import {mkdtemp,rm,readFile,writeFile,readdir,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepareWalloonEdition,retainWalloonEdition,replayWalloonEdition} from "./legislative-edition-store.mjs";
import {headers,rows} from "../research/legislation/walloon-publications-sample.mjs";

// Real captured source metadata sample; bracket counts and capture times are
// synthetic, not an actual publisher export or rights review.
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const bytes=Buffer.from([headers.join(";"),...rows.map(r=>headers.map(h=>quote(r[h])).join(";"))].join("\r\n"));
const revision="d2325abf561625fdb899c99efcdc2299fc87fe8d";
const meta={datasetId:"pw_publicationsdetail",publisher:"Parlement de Wallonie",dataProcessed:"2026-12-10T11:32:26Z",
  license:"CC BY",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",recordsCount:rows.length};
const capture={startedAt:"2026-12-10T21:00:00.000Z",completedAt:"2026-12-10T21:00:03.000Z",normalizerRevision:revision,
  evidence:{observedOn:"2026-12-10",publisherProcessingDate:"2026-12-10",countBefore:rows.length,countAfter:rows.length,
    inputScope:"publisher_export",publisherMetadata:meta,publisherMetadataAfter:{...meta}}};
const prepared=prepareWalloonEdition(bytes,capture);
assert.equal(prepared.audit.coverage.publicationCount,rows.length);
assert.throws(()=>prepareWalloonEdition(bytes,{...capture,evidence:{...capture.evidence,publisherMetadataAfter:null}}),/retention evidence gate/);
assert.throws(()=>prepareWalloonEdition(bytes,{...capture,evidence:{...capture.evidence,countAfter:rows.length+1}}),/retention evidence gate/);
assert.throws(()=>prepareWalloonEdition(bytes,{...capture,evidence:{...capture.evidence,publisherMetadataAfter:{...meta,licenseUrl:"https://example.invalid"}}}),/retention evidence gate/);
assert.throws(()=>prepareWalloonEdition(bytes,{...capture,completedAt:"2026-12-10T20:00:00.000Z"}),/timestamped/);

const root=await mkdtemp(join(tmpdir(),"bdd-private-edition-"));
try{
  const [first,second]=await Promise.all([retainWalloonEdition(root,bytes,capture),retainWalloonEdition(root,bytes,capture)]);
  assert.deepEqual(first,second);
  assert.equal(first.editionId,prepared.editionId);
  assert.deepEqual(await readdir(root),[first.editionId+".json"]);
  const replay=await replayWalloonEdition(root,first.editionId,{normalizerRevision:revision});
  assert.deepEqual(replay.bytes,bytes);
  assert.deepEqual(replay.audit,prepared.audit);
  assert.equal(replay.reviewStatus,"unreviewed_private_research");
  await assert.rejects(replayWalloonEdition(root,first.editionId,{normalizerRevision:"1".repeat(40)}),/recorded normalization revision/);
  const later=await retainWalloonEdition(root,bytes,{...capture,completedAt:"2026-12-10T21:00:04.000Z"});
  assert.notEqual(later.editionId,first.editionId);
  assert.equal(later.rawSha256,first.rawSha256);
  const path=join(root,first.editionId+".json");
  const original=await readFile(path);
  await writeFile(path,Buffer.concat([original,Buffer.from(" ")]));
  await assert.rejects(replayWalloonEdition(root,first.editionId,{normalizerRevision:revision}),/content hash mismatch/);
  await assert.rejects(retainWalloonEdition(root,bytes,capture),/content hash mismatch/);
  assert.equal((await readdir(root)).length,2);
  await chmod(root,0o755);
  await assert.rejects(retainWalloonEdition(root,bytes,capture),/private/);
}finally{await rm(root,{recursive:true,force:true});}
console.log("Legislative edition store: private atomic retention, audit replay, revision and integrity gates passed");
