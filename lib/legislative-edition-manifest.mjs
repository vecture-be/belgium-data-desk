// Internal review envelope. Authenticate reviewers outside this module.
import {createHash} from "node:crypto";
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const instant=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const nonempty=v=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=2048;
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function editionEvidence(replay){
  const {editionId,capture,audit}=replay??{};
  const metadata=audit?.publisherMetadata;
  if(!digest(editionId)||!digest(audit?.rawSha256)||!digest(audit?.normalizedRecordsSha256)||
    !digest(audit?.publicationContentSha256)||!instant(capture?.startedAt)||!instant(capture?.completedAt)||
    capture.startedAt>capture.completedAt||!(/^[a-f0-9]{40}$/.test(capture.normalizerRevision??""))||
    capture.evidence?.inputScope!=="publisher_export"||metadata?.datasetId!=="pw_publicationsdetail"||
    metadata.publisher!=="Parlement de Wallonie"||!nonempty(metadata.licenseUrl)||
    !metadata.licenseUrl.startsWith("https://")||audit.integrity!=="count_corroborated"||
    audit.metadataComparison?.status!=="matched_declarations"||
    audit.coverage?.sourceCoverage!=="not_established"||audit.coverage.rejectedRows!==0||
    audit.coverage.conflictingPublications!==0||audit.coverage.acceptedRows!==audit.coverage.inputRows||!Number.isSafeInteger(audit.coverage.publicationCount)||
    audit.coverage.publicationCount<1)throw Error("Invalid replayed edition evidence");
  return {sourceId:"be:walloon-parliament:pw_publicationsdetail",publisher:metadata.publisher,
    scope:"publisher_export",coverage:"not_established",editionId,rawSha256:audit.rawSha256,
    normalizedRecordsSha256:audit.normalizedRecordsSha256,publicationContentSha256:audit.publicationContentSha256,
    startedAt:capture.startedAt,completedAt:capture.completedAt,normalizerRevision:capture.normalizerRevision,
    publicationCount:audit.coverage.publicationCount,declaredLicenseUrl:metadata.licenseUrl};
}
export function reviewManifest(replay,review){
  const evidence=editionEvidence(replay);
  if(!review||review.decision!=="approved_internal_activation"||
    review.evidenceSha256!==hash(evidence)||!nonempty(review.reviewer)||!nonempty(review.recordId)||
    !instant(review.reviewedAt)||review.reviewedAt<evidence.completedAt||
    review.rights?.decision!=="approved_private_retention_and_internal_use"||
    review.rights.licenseUrl!==evidence.declaredLicenseUrl||!nonempty(review.rights.basis)||
    !nonempty(review.rights.attribution)||!nonempty(review.rights.recordId))
    throw Error("Missing or mismatched explicit edition review and rights record");
  return {format:"legislative-reviewed-edition-v1",evidence,review:{
    decision:review.decision,evidenceSha256:review.evidenceSha256,reviewer:review.reviewer,
    recordId:review.recordId,reviewedAt:review.reviewedAt,rights:{decision:review.rights.decision,
      licenseUrl:review.rights.licenseUrl,basis:review.rights.basis,attribution:review.rights.attribution,recordId:review.rights.recordId}}};
}
export const reviewEvidenceSha256=replay=>hash(editionEvidence(replay));
export function verifyManifest(replay,manifest){
  const expected=reviewManifest(replay,manifest?.review);
  if(JSON.stringify(expected)!==JSON.stringify(manifest))throw Error("Manifest differs from replayed evidence");
  return expected;
}
export function compareEditionEvidence(previous,next){
  const a=editionEvidence(previous),b=editionEvidence(next);
  if(a.sourceId!==b.sourceId||a.scope!==b.scope)throw Error("Incomparable source scopes");
  const rawChanged=a.rawSha256!==b.rawSha256, normalizedChanged=a.normalizedRecordsSha256!==b.normalizedRecordsSha256;
  const contentChanged=a.publicationContentSha256!==b.publicationContentSha256;
  return {previous:a.editionId,next:b.editionId,rawChanged,normalizedChanged,contentChanged,
    normalizerChanged:a.normalizerRevision!==b.normalizerRevision,
    observationOrder:b.startedAt>=a.completedAt?"nonoverlapping_forward":"overlapping_or_reverse",
    interpretation:a.normalizerRevision!==b.normalizerRevision?"normalizer_revision_changed_not_comparable":
      contentChanged?"publication_representation_changed":rawChanged?"raw_representation_changed":
      normalizedChanged?"normalized_observation_changed":"same_reported_content",
    legalChange:"not_established"};
}
