// Reviewed, dated, aggregate relationship evidence. A URL may serve a newer file;
// never treat matching URLs, sizes or headers as current byte identity.
const FAVV_IDS=Object.freeze({
  "national:favv-afsca-operators":"operators",
  "national:fasfc-activity-codes":"pap",
  "national:afsca-smiley":"smiley"
});
const SNAPSHOT="/relationships/favv-2026-12-07.json";
const own=(o,k)=>Object.hasOwn(o,k);
export async function relationshipEvidence(reader,id,selectedUrl){
  if(!own(FAVV_IDS,id))return null;
  const r=await reader.json(SNAPSHOT);
  if(r?.audit_version!==1||r.extraction_dates_aligned!==true)return null;
  const key=FAVV_IDS[id],files=r.files;
  const keys=Object.values(FAVV_IDS);
  if(!files||!keys.every(k=>files[k]&&/^([a-f0-9]{64})$/.test(files[k].sha256)&&Number.isSafeInteger(files[k].rows)&&files[k].rows>0&&files[k].extraction_date_evidence?.unparsed_or_missing_rows===0))return null;
  const dates=keys.map(k=>Object.entries(files[k].extraction_date_evidence.dates||{}));
  if(!dates.every((a,i)=>a.length===1&&/^\d{4}-\d{2}-\d{2}$/.test(a[0][0])&&a[0][0]===dates[0][0][0]&&a[0][1]===files[keys[i]].rows))return null;
  if(files[key].source_url!==selectedUrl)return null;
  const p=r.pap_relationship,s=r.smiley_relationship,o=r.operator_activity,b=r.cbe_candidate_evidence;
  if(!p?.observed||!s?.raw_key_overlap||!o?.operator_field||!b)return null;
  const provenance=Object.entries(FAVV_IDS).map(([dataset_id,k])=>({dataset_id,url:files[k].source_url,sha256:files[k].sha256,rows:files[k].rows,encoding:files[k].encoding,delimiter:files[k].delimiter}));
  const pap={relationship:"operator_activity_to_pap_classification",status:p.publisher_documented&&p.dimension_unique?"publisher_documented_full_file_validated":"not_validated",left_dataset:"national:favv-afsca-operators",right_dataset:"national:fasfc-activity-codes",join_columns:{left:"PAP Id",right:"PAP Id"},right_key_unique:p.dimension_unique,matched_activity_rows:p.observed.left_matched_rows,unmatched_activity_rows:p.observed.left_unmatched_nonmissing_rows,unmatched_distinct_codes:p.observed.left_unmatched_distinct_keys,extra_join_rows:p.observed.extra_left_rows_from_right_fanout,category_code_counts:p.category_code_counts,distinct_raw_operator_ids_by_category:p.distinct_operator_values_by_category,note:"Preserve unmatched rows with a left join; category populations overlap. Counts are of raw operator identifiers, not independently verified CBE establishments."};
  const smiley={relationship:"operator_to_smiley",status:s.status,left_dataset:"national:favv-afsca-operators",right_dataset:"national:afsca-smiley",join_columns:{left:"OP Uniek Nr Id",right:"Vestiging Uniek nr."},matched_distinct_raw_ids:s.raw_key_overlap.matched_distinct_keys,unmatched_smiley_ids:s.raw_key_overlap.right_unmatched_distinct_keys,matched_activity_rows:s.raw_key_overlap.left_matched_rows,smiley_key_unique:s.right.distinct_keys===s.right.rows,geography_evidence:s.geography_evidence,note:s.note};
  return {status:"dated_whole_file_audit",reference_date:dates[0][0][0],audited_at:r.audited_at,source_terms:r.source_terms,validation_run:r.validation_run,report_url:reader.origin+SNAPSHOT,provenance,relationships:key==="pap"?[pap]:key==="smiley"?[smiley]:[pap,smiley],...(key==="operators"?{operator_grain:{activity_rows:files.operators.rows,distinct_raw_operator_ids:o.operator_field.distinct_keys,distinct_raw_organisation_ids:o.organisation_field.distinct_keys,distinct_operator_activity_pairs:o.distinct_operator_activity_pairs,operators_with_multiple_organisation_values:o.operators_with_multiple_organisation_values,checksum_valid_establishment_candidate_ids:b.operator_checksum_valid_establishment_values.distinct_keys,checksum_valid_enterprise_candidate_ids:b.organisation_checksum_valid_enterprise_values.distinct_keys,note:"Raw IDs and checksum-valid candidates are not independently validated CBE identities."}}:{}),note:"Complete Dutch publisher files as downloaded on the audit date; URLs may now serve different bytes. This is snapshot evidence, not a live join or current certification rate. No CBE master-file identity or official municipal boundary match has been established."};
}

// Distinguish independently observed versions of one mutable URL.
export function compareReviewedProfile(card, evidence, id){
  if(!card?.file?.rows_exact||card.validation?.status!=="validated"||!Number.isSafeInteger(card.file.rows)||card.file.rows<0)return null;
  if(evidence?.status!=="dated_whole_file_audit"||!Array.isArray(evidence.provenance))return null;
  const p=evidence.provenance.find(x=>x.dataset_id===id&&x.url===card.file.url);
  if(!p||!Number.isSafeInteger(p.rows)||p.rows<0||p.rows===card.file.rows)return null;
  return {status:"different_reviewed_row_counts",distribution:p.url,
    cached_profile:{rows:card.file.rows,profiled_at:card.profiled_at},
    reviewed_snapshot:{rows:p.rows,reference_date:evidence.reference_date,audited_at:evidence.audited_at,sha256:p.sha256},
    row_count_difference_snapshot_minus_profile:p.rows-card.file.rows,
    note:"Two dated whole-file observations of the same mutable URL have different row counts. Use the snapshot row count only for its dated audit and the cached profile only for its own inspected file. Do not combine column statistics across these observations or infer a current count, exact change time, or inserted/deleted records."};
}
