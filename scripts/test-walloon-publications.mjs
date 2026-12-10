import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {auditExport,publisherMetadataEvidence,corroboratePublisherMetadata} from "./audit-walloon-publications.mjs";
import {buildPublicationIndex} from "../lib/legislative-publication-index.mjs";
import {normalizeWalloonPublications,parseWalloonPublicationExport} from "../lib/walloon-publications.mjs";
import {rows,headers} from "../research/legislation/walloon-publications-sample.mjs";
const evidence={observedOn:"2026-12-10",publisherProcessingDate:"2026-12-09"};
const result=normalizeWalloonPublications(rows,evidence);
assert.equal(result.records.length,rows.length);
assert.equal(result.coverage.sourceCoverage,"not_established");
assert.equal(result.records.find(r=>r.nativeId==="53584").dateEvidence,"future_source_date");
assert.ok(result.records.every(r=>r.legalForce==="not_established"));
assert.deepEqual(normalizeWalloonPublications([...rows].reverse(),evidence),result);
const a=rows[0], media="https://www.parlement-wallonie.be/pwpages?p=podcast&id_ag=123";
const dup=normalizeWalloonPublications([a,{...a,pub_audiovideo:media}],evidence);
assert.equal(dup.records.length,1);
assert.deepEqual(dup.records[0].mediaReferences,[media]);
assert.equal(dup.records[0].sourceRowCount,2);
const conflict=normalizeWalloonPublications([a,{...a,pub_titre:"different title"}],evidence);
assert.equal(conflict.records.length,0);
assert.equal(conflict.conflicts.length,1);
const typed=normalizeWalloonPublications([{...a,pub_type:"DECRET"},{...a,pub_id:"999999",pub_type:"PARCHEMIN"}],evidence);
assert.deepEqual(typed.records.map(r=>r.kind),["draft_or_proposal","adopted_text_transmitted"]);
assert.ok(typed.records.every(r=>r.legalForce==="not_established"));
const malformed=normalizeWalloonPublications([{...a,pub_datum:"2026-02-30"},a],evidence);
assert.equal(malformed.rejected.length,1);
assert.deepEqual(malformed.rejected[0].invalidFields,["pub_datum"]);
assert.equal(malformed.records.length,0);
assert.equal(malformed.conflicts[0].reason,"invalid_row_for_same_publication");
const unrelatedInvalid=normalizeWalloonPublications([{...a,pub_id:"999999",pub_datum:"2026-02-30"},a],evidence);
assert.equal(unrelatedInvalid.records.length,1);
const url=normalizeWalloonPublications([{...a,pub_lien:"https://example.invalid",pub_audiovideo:"123"}],evidence);
assert.equal(url.records[0].documentUrl,null);
assert.equal(url.records[0].unresolvedMediaReferenceCount,1);
// Observed blank title: preserve identifiable metadata and leave the title absent.
const blank=normalizeWalloonPublications([{...a,pub_titre:"   "}],evidence);
assert.equal(blank.records[0].title,null);
assert.equal(blank.records[0].metadataQuality,"title_missing");
assert.equal(blank.coverage.rejectedRows,0);
const roi=normalizeWalloonPublications([
  {...a,pub_type:"ROI",pub_typecomplet:"Règlement d'ordre intérieur"},
  {...a,pub_id:"999999",pub_type:"ROI",pub_typecomplet:"Proposition de modification du Règlement d'ordre intérieur"},
  {...a,pub_id:"999998",pub_type:"ROI",pub_typecomplet:"unknown label"}
],evidence);
assert.deepEqual(roi.records.map(r=>r.kind),["rules_of_procedure_document","unclassified_publication","rules_of_procedure_amendment_proposal"]);
const indexed=buildPublicationIndex(result.records);
assert.equal(indexed.search({query:result.records[0].id}).results[0].id,result.records[0].id);
assert.equal(indexed.search({query:result.records[0].id}).match,"exact_id");
const duplicateReference=buildPublicationIndex([result.records[0],{...result.records[0],id:"be:walloon-parliament:publication:999999",kind:"miscellaneous_document"}]);
const ambiguous=duplicateReference.search({query:result.records[0].reference});
assert.equal(ambiguous.match,"exact_reference");
assert.equal(ambiguous.total,2);
assert.equal(ambiguous.referenceAmbiguous,true);
assert.equal(duplicateReference.search({query:result.records[0].reference,kind:result.records[0].kind}).referenceAmbiguous,false);
assert.equal(indexed.search({query:"be:walloon-parliament:publication:999999"}).total,0);
assert.equal(indexed.search({query:"budget général"}).results[0].nativeId,"53663");
assert.equal(indexed.search({query:"budget zyxnonexistent"}).total,0);
assert.equal(indexed.search({kind:"agenda",from:"2026-12-11"}).results[0].nativeId,"53584");
assert.equal(indexed.search({query:"ODJC 69 (2026-2027)",jurisdiction:"be-flanders"}).total,0);
assert.equal(indexed.search({query:"!!!"}).total,0);
assert.throws(()=>indexed.search({}));
assert.throws(()=>buildPublicationIndex([result.records[0],result.records[0]]));
assert.equal(buildPublicationIndex(blank.records).search({query:blank.records[0].reference}).total,1);
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const csv=[headers.join(";"),...rows.map(r=>headers.map(h=>quote(r[h])).join(";"))].join("\r\n");
const parsed=parseWalloonPublicationExport(csv,evidence);
assert.deepEqual(parsed.records,result.records);
assert.equal(parsed.coverage.inputScope,"local_export");
assert.throws(()=>parseWalloonPublicationExport(csv+'\r\n"unterminated',evidence));
assert.throws(()=>parseWalloonPublicationExport("pub_id;pub_titre\n1;Title",evidence));
// Test the exact offline audit path with the observed sample; counts here are synthetic.
const bytes=Buffer.from(csv);
const audited=auditExport(bytes,{...evidence,countBefore:rows.length,countAfter:rows.length});
assert.equal(audited.integrity,"count_corroborated");
assert.equal(audited.reviewRequired,true);
assert.equal(audited.retrieval.idFailures,0);
assert.equal(audited.retrieval.referenceFailures,0);
assert.equal(auditExport(bytes,{...evidence,inputScope:"publisher_export"}).coverage.inputScope,"publisher_export");
assert.equal(audited.rawSha256,createHash("sha256").update(bytes).digest("hex"));
const nextDay=auditExport(bytes,{...evidence,observedOn:"2026-12-11"});
assert.equal(nextDay.publicationContentSha256,audited.publicationContentSha256);
assert.notEqual(nextDay.normalizedRecordsSha256,audited.normalizedRecordsSha256);
assert.equal(auditExport(bytes,{...evidence,countBefore:rows.length,countAfter:rows.length+1}).integrity,"coverage_unverified");
assert.equal(auditExport(bytes,evidence).coverage.countCorroboration,"unverified_or_changed");
assert.throws(()=>auditExport(Buffer.from([0xff]),evidence));
// The same row count cannot prove an unchanged edition or rights declaration.
const metadata=publisherMetadataEvidence({dataset_id:"pw_publicationsdetail",metas:{default:{
  data_processed:"2026-12-10T11:32:26Z",license:"CC BY",license_url:"https://creativecommons.org/licenses/by/4.0/",
  attributions:["Parlement de Wallonie"],modified_updates_on_data_change:true,modified_updates_on_metadata_change:false
}}});
assert.deepEqual(metadata.attributions,["Parlement de Wallonie"]);
assert.equal(metadata.modifiedUpdatesOnMetadataChange,false);
assert.equal(corroboratePublisherMetadata(metadata,{...metadata}).status,"matched_declared_metadata");
assert.deepEqual(corroboratePublisherMetadata(metadata,{...metadata,license:"changed",dataProcessed:"2026-12-11T00:00:00Z"}),
  {status:"changed_during_observation",changedFields:["dataProcessed","license"]});
assert.equal(corroboratePublisherMetadata(metadata,null).status,"unverified");
assert.equal(corroboratePublisherMetadata({...metadata,dataProcessed:null},{...metadata,dataProcessed:null}).status,"unverified");
const changedEdition=auditExport(bytes,{...evidence,countBefore:rows.length,countAfter:rows.length,
  publisherMetadata:metadata,publisherMetadataAfter:{...metadata,licenseUrl:null}});
assert.equal(changedEdition.coverage.countCorroboration,"matched");
assert.deepEqual(changedEdition.metadataCorroboration,{status:"changed_during_observation",changedFields:["licenseUrl"]});
assert.equal(changedEdition.reviewRequired,true);
assert.throws(()=>publisherMetadataEvidence({dataset_id:"other",metas:{default:{}}}));
console.log("Walloon publication adapter: live-sample replay, grain, temporal and integrity checks passed");
