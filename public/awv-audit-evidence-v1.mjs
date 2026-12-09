// Dated whole-file publisher audits, 2026-12-09; not live guarantees.
// Reproduce with node scripts/audit-awv-month.mjs. Source review and CI logs:
// https://github.com/vecture-be/belgium-data-desk/actions/runs/48404635238
const checked="2026-12-09",root="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
const references={
  sites:{file:"sites.csv",bytes:20500,sha256:"6f2ab19356277ae5f295e0928a0d858e6fd9e6efab8440b0b157367e38263411",records:150},
  directions:{file:"richtingen.csv",bytes:13376,sha256:"5a436d0a29fd7b1d3f973d5c3ebb91e6c24ad07abd17075059cbbd480ff17136",records:290}
};
const months={
  "2026-10":{bytes:57825180,sha256:"79e14e35654da8d851b425deb9e7b98138580a10a70c5016ea0198fcedbf6b72",records:843018,zeros:437142,site_ids:146,quarter_hours:840110,hours:1484,ambiguous:1424,unmatched_direction_records:5952},
  "2026-11":{bytes:56710258,sha256:"2cbe0d2274bfdcf115f77884bf3d0f25c55de202ebd6716066eeefdbbd1a07bd",records:827164,zeros:467378,site_ids:146,quarter_hours:825724,hours:1440,ambiguous:0,unmatched_direction_records:4826}
};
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
export function awvReviewedMonths(){return Object.keys(months)}
