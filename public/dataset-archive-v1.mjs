// Dated publisher directory evidence, not proof of data contents.
// Keep exact source identity and filename convention separate from row semantics.
const AWV_INDEX="https://opendata.apps.mow.vlaanderen.be/fietstellingen/index.html";
const AWV_BASE="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
export const AWV_ARCHIVE_ID="curated:awv-bike-counts-monthly";
const AWV_IDS=new Set([AWV_ARCHIVE_ID,"awv-bike-counts-monthly","national:324819c2-0e02-438f-a002-2e359776068b"]);
const validMonth=s=>/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(String(s));
const monthNumber=s=>Number(s.slice(0,4))*12+Number(s.slice(5,7))-1;
const monthLabel=n=>String(Math.floor(n/12))+"-"+String(n%12+1).padStart(2,"0");
// The directory was inspected 2026-12-09; every month in this interval
// was explicitly listed (89 links). Do not extend without another review.
const reviewed={
  source:AWV_INDEX,reviewed_on:"2026-12-09",months:Array.from({length:89},(_,i)=>monthLabel(monthNumber("2019-08")+i)),
  url_for:month=>AWV_BASE+"data-"+month+".csv",
  references:[{role:"site_reference",url:AWV_BASE+"sites.csv"},{role:"direction_reference",url:AWV_BASE+"richtingen.csv"}],
  documentation:AWV_BASE+"README.md"
};
const lookup=id=>AWV_IDS.has(String(id))?reviewed:null;
export function isPartitionArchive(id){return !!lookup(id)}
export function archivePartition(id,month){
  const r=lookup(id);if(!r||!validMonth(month))return null;
  const listed=r.months.includes(month);
  return {month,status:listed?"listed_at_review":"not_listed_at_review",reviewed_on:r.reviewed_on,source:r.source,
    ...(listed?{url:r.url_for(month),calendar_status:month===r.reviewed_on.slice(0,7)?"month_in_progress_at_review":"calendar_month_ended_at_review"}:{}),
    observation_completeness:"not_verified",
    note:listed?"Publisher directory lists this observation file. Its contents, header, counter coverage and completeness were not verified. An ended calendar month is not proof of a complete file.":"No matching file was listed at the review date. This is not a claim that the current publisher directory has no file."};
}
export function archiveEvidence(id){
  const r=lookup(id);if(!r)return null;
  const first=r.months[0],last=r.months.at(-1),closed=r.months.filter(m=>m<r.reviewed_on.slice(0,7)).at(-1);
  return {source:r.source,reviewed_on:r.reviewed_on,partition_unit:"calendar_month",listed_partitions:r.months.length,
    listed_from:first,listed_through:last,listing_contiguous:r.months.every((m,i)=>!i||monthNumber(m)===monthNumber(r.months[i-1])+1),
    latest_listed:archivePartition(id,last),latest_ended_calendar_month:closed?archivePartition(id,closed):null,
    reference_tables:r.references.map(v=>({...v})),documentation:r.documentation,
    observation_completeness:"not_verified",
    note:"Listing evidence only, not a series row count or observation period. Reference tables are not observations. Consult the current directory for newer files; the reviewed snapshot does not update automatically."};
}
// Exact named archive + month, without discarding place, direction or measure
// qualifiers. Month lookup is discovery, never an analytical count.
export function archiveMonthIntent(query){
  const q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
  const match=/^(?:awv\s+(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)|(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)\s+awv)\s+((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))[?.!]?$/.exec(q);
  return match?{dataset_id:AWV_ARCHIVE_ID,month:match[1]}:null;
}
