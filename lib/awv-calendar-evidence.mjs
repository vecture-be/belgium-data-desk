// Read-only exact selection against a dated, source-pinned evidence asset.
// No generic natural-language aggregation, no publisher downloads at runtime.
import {awvDailySelection,reviewedAwvDaily} from "./awv-daily-evidence.mjs";
import {AWV_SCHEMA_SHA,AWV_CUTOVER} from "../public/awv-observation-v1.mjs";
import {awvReviewedMonthAudit} from "../public/awv-audit-evidence-v1.mjs";
import {AWV_STREAM_FIELDS,expectedAwvCalendar} from "../public/awv-calendar-v1.mjs";
const pathFor=month=>"/relationships/awv-calendar-"+month+".json";
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/\s+/g," ");
const safe=n=>Number.isSafeInteger(n)&&n>=0;
export function awvCalendarIntent(query){
  const daily=awvDailySelection(query);if(daily)return daily;
  const q=fold(query).replace(/[?.!]$/,"");
  const m=/^(?:awv (?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)|(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes) awv) (site|gemeente|municipality|commune) (.+?) ((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))$/.exec(q);
  if(!m)return null;
  if(m[1]==="site"){
    const site=/^(\d{1,20})(?: (in|out|in\/out))?$/.exec(m[2]);
    return site?{month:m[3],site_id:site[1],...(site[2]?{direction:site[2].toUpperCase()}:{})}:null;
  }
  if(m[2].length>100||!/^[\p{L}][\p{L} '\-’]*$/u.test(m[2]))return null;
  return {month:m[3],municipality:m[2]};
}
export function validateAwvCalendarAsset(asset,month){
  const expected=awvReviewedMonthAudit(month);
  if(!expected||!asset||asset.version!==1||asset.month!==month||asset.reviewed_on!==expected.reviewed_on||asset.source!==expected.source||asset.source_sha256!==expected.sha256||asset.schema_sha256!==AWV_SCHEMA_SHA||asset.site_reference_sha256!==expected.reference_join.site_reference_sha256||asset.direction_reference_sha256!==expected.reference_join.direction_reference_sha256||asset.source_records!==expected.records||JSON.stringify(asset.fields)!==JSON.stringify(AWV_STREAM_FIELDS)||!Array.isArray(asset.sites)||!Array.isArray(asset.rows)||!asset.rows.length||asset.rows.length>1000)return null;
  const sites=new Map(),keys=new Set(),calendar=new Map();
  for(const s of asset.sites){
    if(!s||!/^\d+$/.test(s.site_id)||sites.has(s.site_id)||typeof s.name!=="string"||typeof s.municipality!=="string"||![15,60].includes(s.interval)||s.first_measurement_date!==null&&!/^\d{4}-\d{2}-\d{2}$/.test(s.first_measurement_date))return null;
    sites.set(s.site_id,s);
  }
  if(sites.size!==expected.distinct_site_ids)return null;
  let records=0,zeros=0,unmatched=0,ambiguous=0;
  for(const item of asset.rows){
    const r=item?.row;
    if(!Array.isArray(r)||r.length!==AWV_STREAM_FIELDS.length||!sites.has(r[0])||!["IN","OUT","IN/OUT"].includes(r[1])||item.direction_name!==null&&typeof item.direction_name!=="string")return null;
    const k=JSON.stringify(r.slice(0,2));if(keys.has(k))return null;keys.add(k);
    const interval=sites.get(r[0]).interval;
    if(!calendar.has(interval))calendar.set(interval,expectedAwvCalendar(month,interval));
    const cal=calendar.get(interval);
    if(!r.slice(2,6).every(safe)||!r.slice(7,14).every(safe)||r[6]!==null&&!safe(r[6])||r[2]===0||r[3]+r[5]!==r[8]||r[4]>r[3]||r[7]!==cal.expected||r[8]+r[9]!==r[7]||r[2]!==r[8]+r[10]+r[11]+r[12]||r[13]>r[2]||r[6]!==null&&(r[10]+r[11]+r[12]>0||!r[3])||r[8]>0&&(!safe(r[14])||!safe(r[15])||r[14]<1||r[15]>cal.days||r[14]>r[15])||r[8]===0&&(r[14]!==null||r[15]!==null))return null;
    records+=r[2];zeros+=r[4];ambiguous+=r[13];if(item.direction_name===null)unmatched+=r[2];
  }
  if(records!==expected.records||zeros!==expected.explicit_zero_count_fields||ambiguous!==expected.ambiguous_autumn_records||unmatched!==expected.reference_join.unmatched_direction_records)return null;
  return {asset,sites};
}
export function awvCalendarAccess(month){
  return awvReviewedMonthAudit(month)?{status:"dated_calendar_stream_evidence",measure:"FIETSERS",selection:"exact site ID, optional IN/OUT direction, or exact municipality label for site discovery",query_example:"AWV fietstellingen site 100038932 IN "+month,municipality_example:"AWV fietstellingen gemeente Kortrijk "+month,daily_example:"AWV fietstellingen site 100038932 IN "+month+"-01",daily_series_example:"AWV fietstellingen site 100038932 IN "+month+" per dag",report_path:pathFor(month),note:"Calendar coverage assumes an uninterrupted calendar month; not device uptime or official reporting eligibility. No cross-site or direction total is inferred."}:null;
}
export async function reviewedAwvCalendar(reader,intent,{limit=10}={}){
  const base={month:intent.month,measure:"FIETSERS",...(intent.day?{date:intent.month+"-"+String(intent.day).padStart(2,"0")}:intent.daily?{grain:"day"}:{}),...(intent.site_id?{site_id:intent.site_id,...(intent.direction?{direction:intent.direction}:{})}:{municipality:intent.municipality})};
  if(intent.month<AWV_CUTOVER)return {...base,status:"historical_id_mapping_not_verified"};
  const expected=awvReviewedMonthAudit(intent.month);
  if(!expected)return {...base,status:"month_not_audited"};
  const validated=validateAwvCalendarAsset(await reader.json(pathFor(intent.month)),intent.month);
  if(!validated)return {...base,status:"audited_stream_evidence_unavailable"};
  const {asset,sites}=validated;
  const matches=asset.rows.filter(({row:r})=>intent.site_id?r[0]===intent.site_id&&(!intent.direction||r[1]===intent.direction):fold(sites.get(r[0]).municipality)===intent.municipality);
  const provenance={reviewed_on:asset.reviewed_on,source:asset.source,source_sha256:asset.source_sha256,reference_sha256:{sites:asset.site_reference_sha256,directions:asset.direction_reference_sha256},report_url:reader.origin+pathFor(intent.month)};
  if(intent.day||intent.daily)return reviewedAwvDaily(reader,intent,validated,provenance);
  if(!matches.length)return {...base,status:"no_matching_observed_stream",...provenance,note:"No matching observed stream in this dated edition; this is not a zero count, absence of a counter or proof that the municipality has no bicycle traffic."};
  const rows=matches.slice(0,Math.max(1,Math.min(20,limit))).map(({row:r,direction_name})=>{
    const s=sites.get(r[0]),complete=r[9]===0&&r[10]===0&&r[11]===0&&r[12]===0&&r[5]===0&&r[6]!==null;
    return {site_id:r[0],site_name:s.name,municipality:s.municipality,direction:r[1],direction_name,interval_minutes:s.interval,first_measurement_date:s.first_measurement_date,records:r[2],numeric_records:r[3],zero_records:r[4],blank_records:r[5],published_count_sum:r[6],expected_calendar_slots:r[7],matched_calendar_slots:r[8],missing_calendar_slots:r[9],excess_calendar_slots:r[10],off_grid_records:r[11],invalid_records:r[12],ambiguous_local_records:r[13],first_start_day:r[14],last_start_day:r[15],coverage_pct:Math.round(10000*r[8]/r[7])/100,coverage_status:complete?"all_expected_calendar_labels_present":"incomplete_or_anomalous_calendar_coverage"};
  });
  return {...base,status:intent.site_id?"reviewed_stream_count_evidence":"reviewed_municipality_stream_discovery",...provenance,matching_streams:matches.length,returned_streams:rows.length,omitted_streams:matches.length-rows.length,rows,
    note:"Published count sums are sums of numeric records for each individual stream, not counts of unique people. Missing calendar slots are not zeros and may reflect inactivity or missing data. Calendar labels are Europe/Brussels local time; repeated autumn labels have expected multiplicity, not reconstructed UTC identities. Even full label coverage does not establish counter uptime or official reporting eligibility. Never combine directions or sites without a validated grouping."};
}
