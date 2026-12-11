import assert from "node:assert/strict";
import {searchWalloonPublicationMetadata} from "../lib/walloon-metadata-search.mjs";
import {reconcileWalloonEvent,auditWalloonEventCollections} from "../lib/walloon-event-links.mjs";
import {createHash} from "node:crypto";
import {auditExport,comparePublisherMetadata} from "./audit-walloon-publications.mjs";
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
// Observed placeholders remain discoverable, but cannot identify a document even
// when a filter leaves exactly one result.
const placeholders=normalizeWalloonPublications([
  {...a,pub_type:"RAPPORT",pub_reference:"RAPPORT  (2021-2022)"},
  {...a,pub_id:"999999",pub_type:"DOC",pub_reference:"DOC 0 (se2024)"}
],evidence).records;
assert.ok(placeholders.every(r=>r.referenceQuality==="non_identifying"));
const placeholderIndex=buildPublicationIndex(placeholders);
assert.equal(placeholderIndex.search({query:"DOC 0 (se2024)"}).referenceNonIdentifying,true);
assert.equal(placeholderIndex.search({query:placeholders[0].id}).match,"exact_id");
const indexed=buildPublicationIndex(result.records);
assert.equal(indexed.search({query:result.records[0].id}).results[0].id,result.records[0].id);
assert.equal(indexed.search({query:result.records[0].id}).match,"exact_id");
const duplicateReference=buildPublicationIndex([result.records[0],{...result.records[0],id:"be:walloon-parliament:publication:999999",kind:"miscellaneous_document"}]);
const ambiguous=duplicateReference.search({query:result.records[0].reference});
assert.equal(ambiguous.match,"exact_reference");
assert.equal(ambiguous.total,2);
assert.equal(ambiguous.referenceAmbiguous,true);
assert.equal(duplicateReference.search({query:result.records[0].reference,kind:result.records[0].kind}).referenceAmbiguous,false);
const scopedIndex=buildPublicationIndex([
  {...result.records[0],legislatureId:"1",sessionId:"2"},
  {...result.records[0],id:"be:walloon-parliament:publication:999999",legislatureId:"1",sessionId:"3"}
]);
assert.equal(scopedIndex.search({query:result.records[0].reference,legislatureId:"1"}).total,2);
const scopedHit=scopedIndex.search({query:result.records[0].reference,legislatureId:"1",sessionId:"2"});
assert.equal(scopedHit.results[0].id,result.records[0].id);
assert.deepEqual([scopedHit.total,scopedHit.referenceAmbiguous,scopedHit.referenceTotalBeforeFilters],[1,false,2]);
const excluded=scopedIndex.search({query:result.records[0].reference,sessionId:"999"});
assert.deepEqual([excluded.total,excluded.referenceTotalBeforeFilters],[0,2]);
assert.equal(scopedIndex.search({sessionId:"3"}).total,1);
assert.throws(()=>scopedIndex.search({sessionId:3}));
// Large collision buckets must not turn a result cap into missing records or
// understated title/URL counts. One scoped singleton remains non-identifying.
const many=Array.from({length:53},(_,i)=>({...placeholders[0],
  id:"be:walloon-parliament:publication:"+(900000+i),legislatureId:"1",
  sessionId:i<51?"2":i===51?"3":null,title:"Report "+i,
  documentUrl:"https://www.parlement-wallonie.be/report/"+i}));
const crowded=buildPublicationIndex(many);
const all=crowded.search({query:many[0].reference,limit:50});
assert.deepEqual([all.total,all.results.length,all.truncated,all.referenceTotalBeforeFilters],[53,50,true,53]);
const unique=crowded.search({query:many[0].reference,legislatureId:"1",sessionId:"3"});
assert.deepEqual([unique.total,unique.referenceTotalBeforeFilters,unique.referenceAmbiguous,unique.referenceNonIdentifying,unique.results[0].id],
  [1,53,false,true,many[51].id]);
const groups=crowded.referenceDiagnostics();
assert.deepEqual([groups.ambiguousReferenceGroups,groups.recordsWithAmbiguousReference,groups.largestAmbiguousGroup,
  groups.resolvedByScope,groups.stillAmbiguousInScope,groups.missingScope,groups.nonIdentifyingScopeSingletons],
  [1,53,53,1,51,1,1]);
assert.deepEqual([groups.ambiguousGroupExamples[0].distinctTitles,groups.ambiguousGroupExamples[0].distinctDocumentUrls],[53,53]);
assert.deepEqual(buildPublicationIndex([...many].reverse()).referenceDiagnostics(),groups);
assert.equal(indexed.search({query:"be:walloon-parliament:publication:999999"}).total,0);
assert.equal(indexed.search({query:"budget général"}).results[0].nativeId,"53663");
assert.equal(indexed.search({query:"budget zyxnonexistent"}).total,0);
assert.equal(indexed.search({kind:"agenda",from:"2026-12-11"}).results[0].nativeId,"53584");
assert.equal(indexed.search({query:"ODJC 69 (2026-2027)",jurisdiction:"be-flanders"}).total,0);
assert.equal(indexed.search({query:"!!!"}).total,0);
assert.throws(()=>indexed.search({}));
assert.throws(()=>buildPublicationIndex([result.records[0],result.records[0]]));
// An index is an edition, not a mutable view over caller-owned records.
const input=structuredClone(result.records[0]);
const stable=buildPublicationIndex([input]);
const original=structuredClone(input);
input.title="changed externally";input.id="different";input.mediaReferences.push("external mutation");
const returned=stable.search({query:original.id}).results[0];
assert.deepEqual(returned,original);
returned.title="changed via result";returned.mediaReferences.push("result mutation");
assert.deepEqual(stable.search({query:original.id}).results[0],original);
assert.throws(()=>buildPublicationIndex([original,{...original,id:original.id.toUpperCase()}]),/Ambiguous normalized publication identity/);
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
assert.equal(audited.retrieval.scopedReferenceFailures,0);
assert.equal(audited.retrieval.referenceReplayTruncated,0);
// Exercise the same six real source-metadata probes as the full live audit.
assert.equal(audited.retrieval.multilingualSearch.cases.length,6);
assert.ok(audited.retrieval.multilingualSearch.cases.every(c=>c.equivalentToFrench&&c.targetReturned&&c.literalTotal===0));
assert.equal(audited.retrieval.multilingualSearch.negativeTotal,0);
const nativeReference=searchWalloonPublicationMetadata(indexed,{query:"ODJC 69 (2026-2027)",queryLanguage:"en"});
assert.equal(nativeReference.match,"exact_reference");
assert.deepEqual(nativeReference.queryEvidence.appliedMappings,[]);
const unknown=searchWalloonPublicationMetadata(indexed,{query:"unsupportedtopic",queryLanguage:"nl"});
assert.equal(unknown.queryEvidence.mode,"literal_only");
assert.equal(unknown.total,0);
assert.throws(()=>searchWalloonPublicationMetadata(indexed,{query:"budget",queryLanguage:"xx"}));
assert.equal(auditExport(bytes,{...evidence,inputScope:"publisher_export"}).coverage.inputScope,"publisher_export");
assert.equal(audited.rawSha256,createHash("sha256").update(bytes).digest("hex"));
const nextDay=auditExport(bytes,{...evidence,observedOn:"2026-12-11"});
assert.equal(nextDay.publicationContentSha256,audited.publicationContentSha256);
assert.notEqual(nextDay.normalizedRecordsSha256,audited.normalizedRecordsSha256);
assert.equal(auditExport(bytes,{...evidence,countBefore:rows.length,countAfter:rows.length+1}).integrity,"coverage_unverified");
assert.equal(auditExport(bytes,evidence).coverage.countCorroboration,"unverified_or_changed");
assert.throws(()=>auditExport(Buffer.from([0xff]),evidence));
// Equal counts do not establish that the export came from one edition.
const meta={datasetId:"pw_publicationsdetail",dataProcessed:"2026-12-10T11:32:26Z",license:"CC BY",licenseUrl:"https://example.invalid/licence"};
assert.deepEqual(comparePublisherMetadata(meta,{...meta}),{status:"matched_declarations",changedFields:[]});
assert.equal(comparePublisherMetadata(meta,null).status,"unverified");
assert.equal(comparePublisherMetadata({},{}).status,"unverified");
const changed=auditExport(bytes,{...evidence,countBefore:rows.length,countAfter:rows.length,publisherMetadata:meta,publisherMetadataAfter:{...meta,licenseUrl:"https://example.invalid/other"}});
assert.equal(changed.coverage.countCorroboration,"matched");
assert.equal(changed.integrity,"edition_changed_during_export");
assert.deepEqual(changed.metadataComparison.changedFields,["licenseUrl"]);
assert.equal(changed.reviewRequired,true);
console.log("Walloon publication adapter: live-sample replay, grain, temporal and integrity checks passed");

// Live preview IDs and fields; nested list is deliberately synthetic because preview clipped it.
const eventDoc=result.records.find(r=>r.nativeId==="53655");
const eventRow={event_id:"32035",event_count_pub_event:"1",event_publications:JSON.stringify([{pub_id:"53655",pub_type:eventDoc.sourceType}]),publication_pub_id:"53655",publication_pub_type:eventDoc.sourceType,publication_pub_lien:eventDoc.documentUrl};
const linked=reconcileWalloonEvent("32035",[eventRow],result.records,{reportedTotal:1});
assert.deepEqual(linked.corroboratedLinks,[{eventId:"be:walloon-parliament:event:32035",publicationId:eventDoc.id,relation:"publisher_lists_document_for_event"}]);
assert.equal(reconcileWalloonEvent("32035",[eventRow],result.records,{reportedTotal:2}).corroboratedLinks.length,0);
assert.deepEqual(reconcileWalloonEvent("32035",[{...eventRow,publication_pub_lien:"different"}],result.records,{reportedTotal:1}).unresolved[0].issues,["detail_url_mismatch"]);
assert.equal(reconcileWalloonEvent("32035",[eventRow,{...eventRow,event_publications:"[]"}],result.records,{reportedTotal:2}).corroboratedLinks.length,0);

const agendaRow={...eventRow,publication:JSON.stringify({pub_id:"53655",pub_type:eventDoc.sourceType})};
delete agendaRow.publication_pub_id;
assert.equal(reconcileWalloonEvent("32035",[agendaRow],result.records,{reportedTotal:1,sourceCollection:"pw_agenda"}).corroboratedLinks.length,1);
assert.deepEqual(reconcileWalloonEvent("32035",[],result.records,{reportedTotal:0}).anomalies,{no_rows_observed:1});

const otherDoc=result.records.find(r=>r.nativeId==="53582");
const embeddedRow={...agendaRow,event_count_pub_event:"2",event_publications:JSON.stringify([
  {pub_id:eventDoc.nativeId,pub_type:eventDoc.sourceType,pub_lien:eventDoc.documentUrl},
  {pub_id:otherDoc.nativeId,pub_type:otherDoc.sourceType,pub_lien:otherDoc.documentUrl}])};
const eventAudit=auditWalloonEventCollections([
  {status:"observed",sourceCollection:"pw_agenda",rows:[embeddedRow],countBefore:1,countAfter:1},
  {status:"observed",sourceCollection:"pw_publications",rows:[eventRow],countBefore:1,countAfter:1}
],result.records);
assert.equal(eventAudit.collections[0].embeddedOnlyCorroborated,1);
assert.equal(eventAudit.crossCollection.differingMembership,1);
assert.equal(auditWalloonEventCollections([{status:"observed",sourceCollection:"pw_agenda",rows:[embeddedRow],countBefore:2,countAfter:1}],result.records).collections[0].embeddedOnlyCorroborated,0);


// Full graph wiring uses the same event pass, with synthetic count/digest brackets.
// This is an offline regression, not evidence that these bytes were captured live.
const graphSources=[
  {status:"observed",sourceCollection:"pw_agenda",sourceUrl:"https://www.odwb.be/explore/dataset/pw_agenda/download/?format=csv",rawSha256:"a".repeat(64),rows:[embeddedRow],countBefore:1,countAfter:1},
  {status:"observed",sourceCollection:"pw_publications",sourceUrl:"https://www.odwb.be/explore/dataset/pw_publications/download/?format=csv",rawSha256:"b".repeat(64),rows:[eventRow],countBefore:1,countAfter:1}
];
const graphOptions={...evidence,inputScope:"publisher_export",countBefore:rows.length,countAfter:rows.length,
  publisherMetadata:meta,publisherMetadataAfter:meta,eventCollections:graphSources,
  relationshipObservation:{recordedAt:"2026-12-10T12:00:00.000Z"}};
const graphReport=auditExport(bytes,graphOptions).relationshipGraphAudit;
assert.equal(graphReport.status,"measured");
assert.equal(graphReport.graph.relationships,2);
assert.equal(graphReport.graph.statusCounts.corroborated,2);
assert.deepEqual(graphReport.scopeStats.map(s=>s.corroboratedObservations),[2,1]);
assert.equal(graphReport.reviewState,"audit_observation_only");
assert.deepEqual(graphReport.inboundReplay.map(r=>r.controls),[2,1]);
assert.ok(graphReport.inboundReplay.every(r=>r.historicalControl==="not_corroborated_in_current_observation"));
assert.equal(auditExport(bytes,{...graphOptions,eventCollections:graphSources.slice(0,1)}).relationshipGraphAudit.status,"incomplete");
assert.equal(auditExport(bytes,{...graphOptions,eventCollections:[{...graphSources[0],countAfter:2},graphSources[1]]}).relationshipGraphAudit.status,"incomplete");
assert.throws(()=>auditExport(bytes,{...graphOptions,eventCollections:[{...graphSources[0],sourceUrl:"https://example.invalid"},graphSources[1]]}),/source provenance/);
assert.throws(()=>auditExport(bytes,{...graphOptions,countAfter:rows.length+1}),/count\/declaration/);
assert.equal(Object.hasOwn(auditExport(bytes,{...graphOptions,relationshipObservation:null}),"relationshipGraphAudit"),false);
console.log("Walloon source-to-graph replay: scoped counts, uncertainty and retention isolation passed");
