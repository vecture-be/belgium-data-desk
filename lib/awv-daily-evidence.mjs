// Daily evidence is a compact, separately loaded asset for an exact stream.
// It is checked against the previously reviewed monthly stream before use.
import {AWV_DAILY_FIELDS,awvDailyShard,expectedAwvCalendar} from "../public/awv-calendar-v1.mjs";
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const dayPath=(month,site)=>"/relationships/awv-daily-"+month+"-"+awvDailyShard(site)+".json";
export function awvDailySelection(query){
  const q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/\s+/g," ").replace(/[?.!]$/,"");
  const m=/^(?:awv (?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)|(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes) awv) site (\d{1,20}) (in|out|in\/out) ((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))(?:(?:-(0[1-9]|[12]\d|3[01]))| (daily|per dag|par jour))$/.exec(q);
  if(!m)return null;
  return {month:m[3],site_id:m[1],direction:m[2].toUpperCase(),...(m[4]?{day:Number(m[4])}:{daily:true})};
}
export function validateAwvDailyStream(asset,monthly,site,stream){
  const month=monthly.month,cal=expectedAwvCalendar(month,site.interval);
  if(!cal||!asset||asset.version!==1||asset.month!==month||asset.shard!==awvDailyShard(site.site_id)||asset.reviewed_on!==monthly.reviewed_on||asset.source_sha256!==monthly.source_sha256||asset.site_reference_sha256!==monthly.site_reference_sha256||asset.direction_reference_sha256!==monthly.direction_reference_sha256||asset.schema_sha256!==monthly.schema_sha256||JSON.stringify(asset.fields)!==JSON.stringify(AWV_DAILY_FIELDS)||!Array.isArray(asset.streams)||asset.streams.length>1000)return null;
  const matches=asset.streams.filter(s=>s.site_id===site.site_id&&s.direction===stream[1]);
  if(matches.length!==1)return null;
  const s=matches[0];
  if(!Array.isArray(s.days)||s.days.length!==cal.days)return null;
  const perDay=1440/site.interval,totals=[0,0,0,0,0],days=[];
  const validSum=stream[6]!==null;
  let first=null,last=null;
  for(let i=0;i<cal.days;i++){
    const r=s.days[i],expected=cal.labels.subarray(i*perDay,(i+1)*perDay).reduce((a,b)=>a+b,0);
    if(!Array.isArray(r)||r.length!==5||!r.slice(1).every(safe)||r[0]!==null&&!safe(r[0])||r[1]>expected||r[2]>r[1]||r[3]>r[2]||r[4]>r[1]||(validSum&&(r[2]>0)!==(r[0]!==null))||(!validSum&&r[0]!==null))return null;
    if(r[1]){first??=i+1;last=i+1}
    r.forEach((v,j)=>totals[j]+=v??0);
    const complete=validSum&&r[1]===expected&&r[2]===expected;
    days.push({date:month+"-"+String(i+1).padStart(2,"0"),published_count_sum:r[0],expected_calendar_slots:expected,matched_calendar_slots:r[1],missing_calendar_slots:expected-r[1],numeric_records:r[2],zero_records:r[3],ambiguous_local_records:r[4],coverage_status:complete?"all_expected_calendar_labels_present":r[1]===0?"no_observed_calendar_labels":"incomplete_or_anomalous_calendar_coverage"});
  }
  if(!totals.every(safe)||validSum&&totals[0]!==stream[6]||totals[1]!==stream[8]||totals[2]!==stream[3]||totals[3]!==stream[4]||totals[4]!==stream[13]||first!==stream[14]||last!==stream[15])return null;
  const transition=s.autumn_02_start_multiplicity;
  if(month.endsWith("-10")){
    if(!Array.isArray(transition)||transition.length!==60/site.interval||!transition.every(v=>Number.isInteger(v)&&v>=0&&v<=2))return null;
    // The repeated-hour multiplicities must be compatible with the measured
    // slot count on that day, not with an assumed UTC ordering.
    const transitionDay=days.find(d=>d.expected_calendar_slots===perDay+60/site.interval);
    const n=transition.reduce((a,b)=>a+b,0);
    if(!transitionDay||n>transitionDay.matched_calendar_slots||transitionDay.matched_calendar_slots-n>perDay-60/site.interval)return null;
  }else if(transition!==null)return null;
  return {days,transition};
}
export async function reviewedAwvDaily(reader,intent,validated,provenance){
  const {asset,sites}=validated,site=sites.get(intent.site_id);
  const base={month:intent.month,site_id:intent.site_id,direction:intent.direction,measure:"FIETSERS",...(intent.day?{date:intent.month+"-"+String(intent.day).padStart(2,"0")}:{grain:"day"}),...provenance};
  const match=asset.rows.find(({row:r})=>r[0]===intent.site_id&&r[1]===intent.direction);
  if(!match||!site)return {...base,status:"no_matching_observed_stream",note:"No matching observed stream; not a zero count."};
  const cal=expectedAwvCalendar(intent.month,site.interval);
  if(intent.day&&intent.day>cal.days)return {...base,status:"invalid_calendar_date"};
  const path=dayPath(intent.month,intent.site_id),daily=validateAwvDailyStream(await reader.json(path),asset,site,match.row);
  if(!daily)return {...base,status:"audited_daily_evidence_unavailable"};
  const common={...base,site_name:site.name,municipality:site.municipality,direction_name:match.direction_name,interval_minutes:site.interval,daily_report_url:reader.origin+path,scope:"dated_published_stream_counts",note:"Calendar coverage checks local start-label multiplicities, not sensor uptime or UTC ordering. A null count means no reliable numeric sum, not zero. Missing labels are not zero; these are recorded passages, not unique people or official adjusted totals."};
  if(intent.day){
    const row=daily.days[intent.day-1],transitionDay=row.expected_calendar_slots>1440/site.interval;
    return {...common,status:"reviewed_daily_stream_evidence",rows:[row],...(transitionDay?{autumn_02_start_multiplicity:daily.transition,expected_each_repeated_label:2}: {})};
  }
  // Compact positional series: one entry per calendar day, including gaps.
  return {...common,status:"reviewed_daily_stream_evidence",days:daily.days.length,fields:["date","published_count_sum","expected_calendar_slots","matched_calendar_slots","numeric_records","zero_records","ambiguous_local_records"],daily_series:daily.days.map(d=>[d.date,d.published_count_sum,d.expected_calendar_slots,d.matched_calendar_slots,d.numeric_records,d.zero_records,d.ambiguous_local_records]),...(daily.transition?{autumn_02_start_multiplicity:daily.transition,expected_each_repeated_label:2}:{})};
}
