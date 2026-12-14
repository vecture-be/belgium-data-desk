// Count-level cross-check of withheld OCR readings from the Dec 1 regional artifact.
// These are audit evidence, not released PDF observations. A failed hierarchy
// check is not retroactively made to pass by matching a later publication.
const ROOT="/historical-data/regional-count-evidence-v1.json";
const SCOPES=["houses","apartments","building_land"];
const isCount=v=>Number.isSafeInteger(v)&&v>=0;
export function compareRecoveredReadings(readings,xlsx,zip){
  const values=readings.filter(v=>v!==null);
  if(!values.length)return "no_numeric_reading";
  if(!isCount(xlsx)||!isCount(zip)||xlsx!==zip)return "structured_missing_or_disagree";
  if(values.some(v=>!isCount(v)||v!==xlsx))return "ocr_disagrees";
  return values.length>=2?"match_two_pdf":"match_one_pdf";
}
// Preserve the frozen internal audit classification, but describe the actual publication relationship in output.
export function readingAgreementStatus(status,readings,sources){
  if(status!=="match_two_pdf")return status;
  const matched=readings.filter(([,v])=>v!==null).map(([id])=>sources[id]);
  if(matched.length===2&&matched[0].edition===matched[1].edition&&new Set(matched.map(x=>x.lang)).size===2&&matched.every(x=>["nl","fr"].includes(x.lang)))return "match_both_language_editions";
  return "match_multiple_pdf_readings";
}
export async function regionalCountEvidence(assets,{area,scope,yearFrom,yearTo,structuredVersion,structuredRows,publishedRows}){
  if(!/^\d{2}000$/.test(area)||!SCOPES.includes(scope))return null;
  const data=await assets.json(ROOT);
  if(data?.version!=="2026-12-14.1"||!Array.isArray(data.rows)||!Array.isArray(data.sources)||data.scopes?.join()!==SCOPES.join())return null;
  if(data.structured_version!==structuredVersion)return {status:"snapshot_version_mismatch",note:"Archived OCR evidence is not certified against this structured snapshot version."};
  const years=new Map(structuredRows.map(r=>[r.year,r])),released=new Set(publishedRows.map(r=>r.year)),rows=[],sources={},seen=new Set();
  for(const [a,year,s,evidence] of data.rows){
    if(String(a)+"000"!==area||s!==SCOPES.indexOf(scope)||year<yearFrom||year>yearTo||released.has(year))continue;
    if(seen.has(year)||!Array.isArray(evidence)||!evidence.length)return null;
    seen.add(year);
    const entries=[],pdfs=new Set();
    for(const [id,count] of evidence){
      const source=data.sources[id];
      if(!source||typeof source.sha256!=="string"||!source.url?.startsWith("https://doc.statbel.fgov.be/publications/S440.A1/")||pdfs.has(source.sha256)||count!==null&&!isCount(count))return null;
      pdfs.add(source.sha256);sources[id]=source;
      entries.push({source_id:id,pdf_reading:count});
    }
    const r=years.get(year),status=compareRecoveredReadings(entries.map(e=>e.pdf_reading),r?.xlsx??null,r?.zip??null);
    rows.push({year,status:readingAgreementStatus(status,evidence,data.sources),readings:entries,structured_xlsx:r?.xlsx??null,structured_zip:r?.zip??null,release_status:"withheld_from_pdf_preview"});
  }
  if(!rows.length)return null;
  rows.sort((a,b)=>a.year-b.year);
  return {status:"count_only_cross_check",evidence_version:data.version,source_run:data.source_run,source_artifact:data.source_artifact,readings_sha256:data.readings_sha256,structured_manifest_sha256:data.structured_manifest_sha256,
    rows,sources,note:"Recovered OCR candidate readings from national-anchor-selected column groups. Original administrative sum checks did not pass; only annual transaction counts are compared. Exact matches are corroboration, not proof of definition equivalence or validation of proceeds/area. The rows remain outside the released PDF preview. Dutch and French readings of the same annual publication are separate OCR inputs, not independent statistical sources. Structured editions may share underlying source data."};
}
