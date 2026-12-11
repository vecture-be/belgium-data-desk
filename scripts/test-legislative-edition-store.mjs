import assert from "node:assert/strict";
import {mkdtemp,rm,readFile,writeFile,readdir,chmod} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prepareWalloonEdition,retainWalloonEdition,replayWalloonEdition,readActiveWalloonEdition,activateWalloonEdition} from "./legislative-edition-store.mjs";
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

import {reviewEvidenceSha256,reviewManifest,verifyManifest,compareEditionEvidence} from "../lib/legislative-edition-manifest.mjs";
import {refreshReviewedWalloonEdition} from "./refresh-legislative-editions.mjs";
import {openActiveLegislativeQueryFacade} from "../lib/legislative-query-facade.mjs";
import {executeLegislativeRequest,validateLegislativeRequest} from "./legislative-runtime.mjs";
import {previewLegislativeSearch,proposedLegislativeSearch} from "./legislative-interface-preview.mjs";
const activationRoot=await mkdtemp(join(tmpdir(),"bdd-private-activation-"));
try{
  const a=await retainWalloonEdition(activationRoot,bytes,capture);
  const laterCapture={...capture,startedAt:"2026-12-10T21:01:00.000Z",completedAt:"2026-12-10T21:01:03.000Z"};
  const b=await retainWalloonEdition(activationRoot,bytes,laterCapture);
  const replayA=await replayWalloonEdition(activationRoot,a.editionId,{normalizerRevision:revision});
  const replayB=await replayWalloonEdition(activationRoot,b.editionId,{normalizerRevision:revision});
  const reviewFor=replay=>({decision:"approved_internal_activation",evidenceSha256:reviewEvidenceSha256(replay),
    reviewer:"synthetic test reviewer",recordId:"synthetic-test-review",reviewedAt:"2026-12-10T21:02:00.000Z",
    rights:{decision:"approved_private_retention_and_internal_use",licenseUrl:meta.licenseUrl,
      basis:"synthetic fixture only",attribution:"Parlement de Wallonie",recordId:"synthetic-test-rights"}});
  const reviewA=reviewFor(replayA),reviewB=reviewFor(replayB);
  const manifestA=reviewManifest(replayA,reviewA),manifestB=reviewManifest(replayB,reviewB);
  assert.throws(()=>reviewManifest(replayB,reviewA),/mismatched/);
  assert.throws(()=>reviewManifest(replayA,{...reviewA,rights:null}),/mismatched/);
  assert.throws(()=>verifyManifest(replayA,{...manifestA,evidence:{...manifestA.evidence,rawSha256:"0".repeat(64)}}),/differs/);
  assert.equal(compareEditionEvidence(replayA,replayB).interpretation,"same_reported_content");
  assert.equal(await readActiveWalloonEdition(activationRoot),null);
  assert.equal((await openActiveLegislativeQueryFacade(activationRoot)).describe().walloon,"unavailable");
  const at="2026-12-10T21:03:00.000Z";
  const first=await activateWalloonEdition(activationRoot,{manifest:manifestA,expectedCurrent:null,activatedAt:at});
  assert.equal(first.pointer.generation,1);
  assert.equal((await readActiveWalloonEdition(activationRoot)).token,first.token);
  const pinned=await openActiveLegislativeQueryFacade(activationRoot);
  const metrics=[];
  const run=request=>executeLegislativeRequest({directory:activationRoot,normalizerRevision:revision,request,onMetric:m=>metrics.push(m)});
  const firstView=await run({operation:"getPublication",params:{id:"be:walloon-parliament:publication:53663"}});
  assert.equal(firstView.status,"ok");
  assert.equal(firstView.result.status,"observed");
  assert.equal(firstView.result.activation.generation,1);
  assert.equal(firstView.result.activation.review,undefined);
  assert.equal(firstView.result.activation.attribution,"Parlement de Wallonie");
  assert.equal(metrics[0].status,"ok");
  assert.ok(metrics[0].responseBytes>0);
  assert.throws(()=>validateLegislativeRequest({operation:"search",params:{query:"budget",queryLanguage:"fr",limitPerSource:21}}));
  assert.throws(()=>validateLegislativeRequest({operation:"refresh",params:{}}));
  assert.throws(()=>validateLegislativeRequest({operation:"describe",params:{directory:"/tmp"}}));
  const wrongRevision=await executeLegislativeRequest({directory:activationRoot,normalizerRevision:"1".repeat(40),request:{operation:"describe"}});
  assert.equal(wrongRevision.status,"edition_or_query_failed");
  const pubId="be:walloon-parliament:publication:53663";
  assert.equal(pinned.getPublication({id:pubId}).status,"observed");
  assert.equal(pinned.search({query:pubId,queryLanguage:"fr"}).activation.token,first.token);
  assert.equal(pinned.describe().chamber,"unavailable");
  const candidate={editionId:b.editionId,normalizerRevision:revision,review:reviewB,expectedCurrent:first.token,activatedAt:at};
  const rejected=await refreshReviewedWalloonEdition(activationRoot,{...candidate,review:reviewA});
  assert.equal(rejected.status,"quarantined_candidate");
  assert.equal((await readActiveWalloonEdition(activationRoot)).token,first.token);
  // A preexisting writer lock models an interrupted process before pointer replacement.
  await writeFile(join(activationRoot,".activation.lock"),"interrupted",{mode:0o600});
  await assert.rejects(refreshReviewedWalloonEdition(activationRoot,candidate),/EEXIST/);
  assert.equal((await readActiveWalloonEdition(activationRoot)).token,first.token);
  await rm(join(activationRoot,".activation.lock"));
  const concurrent=await Promise.allSettled([refreshReviewedWalloonEdition(activationRoot,candidate),
    refreshReviewedWalloonEdition(activationRoot,candidate)]);
  assert.equal(concurrent.filter(x=>x.status==="fulfilled").length,1);
  const second=await readActiveWalloonEdition(activationRoot);
  assert.equal(second.pointer.generation,2);
  assert.equal(second.pointer.previousEditionId,a.editionId);
  assert.equal((await openActiveLegislativeQueryFacade(activationRoot)).describe().activation.generation,2);
  assert.equal(pinned.getPublication({id:pubId}).activation.token,first.token);
  await assert.rejects(activateWalloonEdition(activationRoot,{manifest:manifestA,expectedCurrent:second.token,activatedAt:at}),/later nonoverlapping/);
  const back=await activateWalloonEdition(activationRoot,{manifest:manifestA,expectedCurrent:second.token,activatedAt:at,operation:"rollback"});
  assert.equal(back.pointer.generation,3);
  assert.notEqual(back.token,first.token);
  assert.equal((await openActiveLegislativeQueryFacade(activationRoot)).describe().activation.generation,3);
  assert.equal(pinned.describe().activation.generation,1);
  const rolled=await run({operation:"search",params:{query:pubId,queryLanguage:"fr"}});
  assert.equal(rolled.status,"ok");
  assert.equal(rolled.result.activation.generation,3);
  assert.equal(rolled.result.groups[0].results[0].record.id,pubId);
  const preview=await previewLegislativeSearch({directory:activationRoot,normalizerRevision:revision},{query:pubId,queryLanguage:"fr"});
  assert.equal(proposedLegislativeSearch.name,"legislative_search");
  assert.equal(preview.publicReleaseApproved,false);
  assert.equal(preview.edition.generation,3);
  assert.equal(preview.groups[0].results[0].id,pubId);
  assert.equal(preview.groups[0].results[0].mediaReferences,undefined);
  assert.equal(preview.groups[0].results[0].committeeId,undefined);
  assert.equal(preview.groups[0].results[0].legalForce,"not_established");
  assert.equal(preview.edition.token,undefined);
  await assert.rejects(previewLegislativeSearch({directory:activationRoot,normalizerRevision:revision},{query:pubId,queryLanguage:"fr",source:"chamber"}));
  const requests=await Promise.all([run({operation:"describe"}),run({operation:"describe"}),run({operation:"describe"})]);
  assert.equal(requests.filter(r=>r.status==="busy").length,1);
  assert.equal(requests.filter(r=>r.status==="ok").length,2);
  await assert.rejects(refreshReviewedWalloonEdition(activationRoot,candidate),/Expected-current/);
  const missing=await refreshReviewedWalloonEdition(activationRoot,{...candidate,editionId:"0".repeat(64)});
  assert.equal(missing.status,"quarantined_candidate");
  await writeFile(join(activationRoot,b.editionId+".json"),"corrupted",{mode:0o600});
  assert.equal((await refreshReviewedWalloonEdition(activationRoot,{...candidate,expectedCurrent:back.token})).status,"quarantined_candidate");
  assert.equal((await readActiveWalloonEdition(activationRoot)).token,back.token);
  assert.equal((await readdir(activationRoot)).filter(x=>x.startsWith(".activation")).length,0);
}finally{await rm(activationRoot,{recursive:true,force:true});}
console.log("Reviewed edition activation: binding, quarantine, concurrent CAS and rollback tests passed");
