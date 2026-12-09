// Dated whole-file publisher audits, 2026-12-09; not live guarantees.
// Reproduce with node scripts/audit-awv-month.mjs. Source review and CI logs:
// https://github.com/vecture-be/belgium-data-desk/actions/runs/48404635238
const checked="2026-12-09",root="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
const references={
  sites:{file:"sites.csv",bytes:20500,sha256:"6f2ab19356277ae5f295e0928a0d858e6fd9e6efab8440b0b157367e38263411",records:150},
  directions:{file:"richtingen.csv",bytes:13376,sha256:"5a436d0a29fd7b1d3f973d5c3ebb91e6c24ad07abd17075059cbbd480ff17136",records:290}
};
const months={
  "2026-07":{"bytes":57334502,"sha256":"ba5d148a7effd7f8feaa51196ddd825d5011862be9682fb870a9eb5a03821cb7","records":835680,"zeros":389286,"site_ids":143,"quarter_hours":834192,"hours":1488,"ambiguous":0,"unmatched_direction_records":5952},
  "2026-08":{"bytes":57387655,"sha256":"3987cce85a6bfe9f2902196221c49dd2b10b7e752183d3d60fa1f5437bed0200","records":836520,"zeros":399478,"site_ids":143,"quarter_hours":835032,"hours":1488,"ambiguous":0,"unmatched_direction_records":5952},
  "2026-09":{"bytes":54601367,"sha256":"b993e023070a3d566e6d4dbcb31b5088f5b0fb76c703da39f4037cd8d79834df","records":795768,"zeros":388308,"site_ids":143,"quarter_hours":794328,"hours":1440,"ambiguous":0,"unmatched_direction_records":5760},
  "2026-10":{bytes:57825180,sha256:"79e14e35654da8d851b425deb9e7b98138580a10a70c5016ea0198fcedbf6b72",records:843018,zeros:437142,site_ids:146,quarter_hours:840110,hours:1484,ambiguous:1424,unmatched_direction_records:5952},
  "2026-11":{bytes:56710258,sha256:"2cbe0d2274bfdcf115f77884bf3d0f25c55de202ebd6716066eeefdbbd1a07bd",records:827164,zeros:467378,site_ids:146,quarter_hours:825724,hours:1440,ambiguous:0,unmatched_direction_records:4826}
};
// Historical editions were audited separately. No current site/direction join is inferred.
const historicalMonths={
  "2026-06": {
    "bytes": 50958275,
    "sha256": "9e8c9df1cc162169ca6cc72b24b2f973f05f37924b5fee83e1e2125d35e2eb10",
    "records": 823598,
    "zeros": 391493,
    "site_ids": 144,
    "quarter_hours": 823598,
    "hours": 0,
    "ambiguous": 0,
    "blanks": 11134
  },
  "2019-08": {
    "bytes": 7526089,
    "sha256": "4236baf58df6dcaf1668d4d162c8db2eacef0085e0170f362423a46ffabc988c",
    "records": 123148,
    "zeros": 63072,
    "site_ids": 24,
    "quarter_hours": 123148,
    "hours": 0,
    "ambiguous": 0,
    "blanks": 1492
  }
};
export function awvReviewedHistoricalAudit(month){
  if(!Object.hasOwn(historicalMonths,month))return null;
  const r=historicalMonths[month];
  return {reviewed_on:checked,source:root+"data-"+month+".csv",bytes:r.bytes,sha256:r.sha256,content_length_verified:true,scope:"dated_whole_partition",records:r.records,records_conforming:r.records,malformed_records:0,invalid_records:0,blank_count_fields:r.blanks,explicit_zero_count_fields:r.zeros,distinct_site_ids:r.site_ids,count_types_seen:["FIETSERS"],directions_seen:["IN","OUT"],ordinary_wall_intervals:[{minutes:15,records:r.quarter_hours}],non_dst_repeated_local_keys:0,duplicate_check_complete:true,site_id_namespace:"pre_2026_07_internal_sequence",reference_join:{status:"historical_namespace_mapping_not_available"},note:"Complete dated source bytes checked, not expected observation completeness. Blank counts are not zeros. Current EcoCounter IDs and locations cannot be inferred from these internal IDs."};
}
export function awvReviewedHistoricalMonths(){return Object.keys(historicalMonths).sort()}
export function awvReviewedReferenceAudit(role){
  if(!Object.hasOwn(references,role))return null;
  const {file,...r}=references[role];
  return {reviewed_on:checked,source:root+file,...r,content_length_verified:true,malformed_records:0,invalid_records:0,repeated_keys:0,...(role==="directions"?{orphan_site_keys:0}:{}),note:"Dated whole-file audit. Reference records are not operational counters or historical location mappings."};
}
export function awvReviewedMonthAudit(month){
  if(!Object.hasOwn(months,month))return null;
  const r=months[month];
  return {reviewed_on:checked,source:root+"data-"+month+".csv",bytes:r.bytes,sha256:r.sha256,content_length_verified:true,scope:"dated_whole_partition",records:r.records,records_conforming:r.records,malformed_records:0,invalid_records:0,blank_count_fields:0,explicit_zero_count_fields:r.zeros,distinct_site_ids:r.site_ids,count_types_seen:["FIETSERS"],directions_seen:["IN","OUT"],ordinary_wall_intervals:[{minutes:15,records:r.quarter_hours},{minutes:60,records:r.hours}],ambiguous_autumn_records:r.ambiguous,non_dst_repeated_local_keys:0,duplicate_check_complete:true,
    ...(month==="2026-10"?{autumn_start_label_audit:{date:"2026-10-25",expected_multiplicity:2,quarter_hour_streams_with_each_02xx_start_once:284,quarter_hour_streams_without_any_02xx_start:6,hourly_streams_with_02_start_once:2,streams_with_repeated_02xx_start_labels:0,note:"The audited edition does not exhibit the repeated local start labels described by the README. This establishes a calendar-label discrepancy, not the underlying cause or a loss of a known number of passages."}}:{}),
    reference_join:{basis:"dated_current_reference_files",site_reference_sha256:references.sites.sha256,direction_reference_sha256:references.directions.sha256,matched_site_records:r.records,unmatched_site_records:0,matched_direction_records:r.records-r.unmatched_direction_records,unmatched_direction_records:r.unmatched_direction_records,unmatched_direction_keys:[["300026110","IN"],["300026110","OUT"]],ordinary_interval_mismatch_records:0,note:"Preserve observations with a left join; missing direction descriptions are not missing measurements. Do not silently drop them or infer direction labels."},
    note:"Entire response bytes audited on the review date, not guaranteed current bytes, expected interval completeness, operational status, official aggregation eligibility, or a national bicycle total."};
}
export function awvReviewedMonths(){return Object.keys(months).sort()}
