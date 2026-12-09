import { awvReviewedMonths, awvReviewedHistoricalMonths } from "./awv-audit-evidence-v1.mjs";
import { awvSchema } from "./awv-observation-v1.mjs";
import snapshot from "./dataset-archive-snapshot-v1.mjs";
// Dated publisher directory evidence, not proof of data contents.
// Keep exact source identity and filename convention separate from row semantics.
const AWV_INDEX="https://opendata.apps.mow.vlaanderen.be/fietstellingen/index.html";
const AWV_BASE="https://opendata.apps.mow.vlaanderen.be/fietstellingen/";
export const AWV_ARCHIVE_ID="curated:awv-bike-counts-monthly";
const AWV_IDS=new Set([AWV_ARCHIVE_ID,"awv-bike-counts-monthly","national:324819c2-0e02-438f-a002-2e359776068b"]);
const validMonth=s=>/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(String(s));
const monthNumber=s=>Number(s.slice(0,4))*12+Number(s.slice(5,7))-1;
// The generated snapshot is shared by the Worker and browser. It contains
// only observed directory entries, not inferred dates or parsed observations.
const reviewed={
  source:AWV_INDEX,reviewed_on:snapshot.reviewed_on,status:snapshot.status,
  last_attempt:snapshot.last_attempt,listing_sha256:snapshot.listing_sha256,
  months:snapshot.entries.map(e=>e.month),entries:new Map(snapshot.entries.map(e=>[e.month,e])),
  url_for:month=>AWV_BASE+"data-"+month+".csv",
  references:[{role:"site_reference",reference_id:AWV_ARCHIVE_ID+"@sites",url:AWV_BASE+"sites.csv"},{role:"direction_reference",reference_id:AWV_ARCHIVE_ID+"@directions",url:AWV_BASE+"richtingen.csv"}],
  documentation:AWV_BASE+"README.md"
};
const lookup=id=>AWV_IDS.has(String(id))?reviewed:null;
export function isPartitionArchive(id){return !!lookup(id)}
export function archivePartition(id,month){
  const r=lookup(id);if(!r||!validMonth(month))return null;
  const entry=r.entries.get(month),listed=!!entry;
  return {month,status:listed?"listed_at_review":"not_listed_at_review",reviewed_on:r.reviewed_on,source:r.source,listing_status:r.status,...(r.last_attempt?{last_refresh_attempt:r.last_attempt}:{}),
    ...(listed?{partition_id:AWV_ARCHIVE_ID+"@"+month,url:r.url_for(month),...(entry.display_size?{publisher_display_size:entry.display_size}:{}),...(entry.publisher_creation_date?{publisher_creation_date:entry.publisher_creation_date}:{}),calendar_status:month===r.reviewed_on.slice(0,7)?"month_in_progress_at_review":"calendar_month_ended_at_review"}:{}),
    observation_completeness:"not_verified",
    note:listed?"Publisher directory lists this observation file. Its complete contents, counter coverage and completeness were not verified; see the reviewed publisher schema. An ended calendar month is not proof of a complete file.":"No matching file was listed at the review date. This is not a claim that the current publisher directory has no file."};
}
export function archiveEvidence(id){
  const r=lookup(id);if(!r)return null;
  const first=r.months[0],last=r.months.at(-1),closed=r.months.filter(m=>m<r.reviewed_on.slice(0,7)).at(-1);
  return {source:r.source,reviewed_on:r.reviewed_on,listing_status:r.status,...(r.last_attempt?{last_refresh_attempt:r.last_attempt}:{}),...(r.listing_sha256?{listing_sha256:r.listing_sha256}:{}),partition_unit:"calendar_month",listed_partitions:r.months.length,
    listed_from:first,listed_through:last,listing_contiguous:r.months.every((m,i)=>!i||monthNumber(m)===monthNumber(r.months[i-1])+1),
    latest_listed:archivePartition(id,last),latest_ended_calendar_month:closed?archivePartition(id,closed):null,
    reference_tables:r.references.map(v=>({...v})),documentation:r.documentation,schema_evidence:awvSchema("observations"),whole_file_audited_months:[...awvReviewedHistoricalMonths(),...awvReviewedMonths()].sort(),analytical_months:awvReviewedMonths(),historical_audited_unmapped_months:awvReviewedHistoricalMonths(),
    observation_completeness:"not_verified",
    note:"Listing evidence only, not a series row count or observation period. Reference tables are not observations. Refreshed during deployments; a failed refresh retains the last valid dated listing. File size and creation date, when present, are publisher directory labels, not observation dates."};
}
// Only exact listed months become usable virtual partition IDs. The caller
// cannot pass a URL or select a future/unlisted path.
export function archivePartitionId(id){
  const match=/^curated:awv-bike-counts-monthly@((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))$/.exec(String(id??""));
  return match?archivePartition(AWV_ARCHIVE_ID,match[1]):null;
}
export function archiveReferenceId(id){
  const r=reviewed.references.find(v=>v.reference_id===String(id??""));
  return r?{...r,schema_role:r.role==="site_reference"?"sites":"directions"}:null;
}
// Exact named archive + month, without discarding place, direction or measure
// qualifiers. Month lookup is discovery, never an analytical count.
export function archiveMonthIntent(query){
  const q=String(query??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
  const match=/^(?:awv\s+(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)|(?:fietstellingen|bicycle counts|bike counts|comptages cyclistes)\s+awv)\s+((?:19|20)\d{2}-(?:0[1-9]|1[0-2]))[?.!]?$/.exec(q);
  return match?{dataset_id:AWV_ARCHIVE_ID,month:match[1]}:null;
}
