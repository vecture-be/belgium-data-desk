// Dated whole-file aggregate audit. No assertion of current byte identity.
const ROOT="/relationships/fluvius-2026-12-08.json";
const IDS=new Set(["curated:fluvius-private-ev-chargepoints","harvest:fluvius:1_21-aangemelde-oplaadpunten-voor-ev","curated:fluvius-storage-systems","harvest:fluvius:1_22-energieopslagsystemen-gekoppeld-op-distributienet","curated:fluvius-consumption-street","harvest:fluvius:1_03-verbruiksgegevens-op-straatniveau","curated:fluvius-local-production-municipality","harvest:fluvius:1_33-lp-open-data-fluvius"]);
const BASE="https://opendata.fluvius.be/explore/dataset/";
const hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const count=n=>Number.isSafeInteger(n)&&n>=0;
export async function fluviusEvidence(reader,id,selectedUrl){
  if(!IDS.has(id)||typeof selectedUrl!=="string")return null;
  const report=await reader.json(ROOT);
  if(report?.version!==1||!hash(report.artifact_sha256)||!Array.isArray(report.datasets)||report.licence_url!=="https://opendata.fluvius.be/p/licentieopendatafluvius/")return null;
  const matches=report.datasets.filter(d=>Array.isArray(d.ids)&&d.ids.includes(id)&&BASE+d.slug+"/download/?format=csv"===selectedUrl);
  if(matches.length!==1)return null;
  const {ids,slug,...d}=matches[0];
  if(!hash(d.sha256)||!Number.isFinite(Date.parse(d.downloaded_at))||!count(d.bytes)||d.bytes===0||!count(d.rows)||d.rows===0||!count(d.groups)||d.groups>d.rows||!count(d.invalid_key_groups)||d.invalid_key_groups>d.groups||!count(d.incomplete_measure_groups)||d.incomplete_measure_groups>d.groups||!d.keys?.length||!d.units||!d.period)return null;
  for(const tally of [d.invalid_keys,d.invalid_measures])if(!tally||Object.values(tally).some(n=>!count(n)||n>d.rows))return null;
  if(d.source_grain_evidence&&d.source_grain_evidence.distinct_keys+d.source_grain_evidence.duplicate_key_rows!==d.rows)return null;
  if(d.source_id_evidence&&d.source_id_evidence.distinct_nonblank_raw_labels+d.source_id_evidence.blank_rows+d.source_id_evidence.duplicate_nonblank_label_rows!==d.rows)return null;
  return {status:"dated_whole_file_audit",...d,distribution:selectedUrl,licence_url:report.licence_url,audit_run:report.audit_run,artifact_sha256:report.artifact_sha256,report_url:reader.origin+ROOT,
    coverage_note:"Observed period labels in the audited file; not proof of every intervening year/month, geographic coverage or complete observations.",
    audit_note:"These are counts and measures from a dated complete-file audit, not a current-file guarantee. No numerical query tool or validated cross-geography join is implied. Invalid-row counts by column may overlap."};
}
