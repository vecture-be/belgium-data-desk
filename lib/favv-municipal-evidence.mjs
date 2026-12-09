// Narrow reviewed observations for the existing dataset discovery contract.
// No arbitrary query, guessed population, live claim or inferred zero.
import {reviewedSearchPlace} from "../statbel.mjs";
const PATH="/relationships/favv-municipalities-2026-12-07-v3.json";
const DATE="2026-12-07";
export const FAVV_OPERATOR_ID="national:favv-afsca-operators",FAVV_SMILEY_ID="national:afsca-smiley";
const FIELDS=["distinct_raw_operator_ids","activity_rows_for_resolved_operator_ids","distinct_raw_organisation_ids","distinct_raw_smiley_ids","raw_smiley_ids_matching_operator_and_municipality"];
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function favvMunicipalIntent(q){
  // Fully anchored grammar; do not silently remove arbitrary qualifiers.
  const text=fold(q).replace(/[’]/g,"'").replace(/\s*[?!.]+\s*$/,"").replace(/\b(favv|afsca|fasfc)-(?=operator|operateur|smiley|activiteit)/g,"$1 ").trim();
  const agency="(?:favv|afsca|fasfc)";
  const measure="(operator ids|operators|operatoren|operateurs|betriebe|activity rows|activiteitsrijen|lignes d'activite|organisation ids|organisatie ids|smiley ids|smileys)";
  const prefix="(?:how many |number of |count of |hoeveel |aantal |combien d'|combien de |nombre d'|nombre de |wie viele |anzahl der |anzahl )?";
  const copula="(?: are there| zijn er| gibt es)?";
  const separator=" (?:in|of|van|de|a|en) ";
  let m=new RegExp("^"+prefix+agency+" "+measure+copula+separator+"(.+)$").exec(text);
  if(!m)m=new RegExp("^"+prefix+measure+" "+agency+copula+separator+"(.+)$").exec(text);
  if(!m)return null;
  let place=m[2],date=null,unsupported=null;
  const dated=/^(.+?) (?:as of |on |op |au |am )?(\d{4}-\d{2}-\d{2}|\d{4})$/.exec(place);
  if(dated){place=dated[1];date=dated[2]}
  if(/\b(?:today|current|currently|latest|vandaag|momenteel|actueel|aujourd'hui|actuellement|heute|aktuell)\b/.test(place))unsupported="current_observation_not_supported";
  else if(/\b(?:and|or|en|et|und|vs|versus)\b|[,;]/.test(place))unsupported="multiple_or_comparison_selection_not_supported";
  else if(/\b(?:per|by|par|naar|excluding|except|without|zonder|sauf|hors|since|from|until|between|rate|ratio|percentage|restaurants?|retail|inspections?|controles?|certified)\b/.test(place))unsupported="qualified_selection_not_supported";
  const i=/smiley/.test(m[1])?3:/activity rows|activiteitsrijen|lignes d'activite/.test(m[1])?1:/organisation|organisatie/.test(m[1])?2:0;
  return {place,date,measure:FIELDS[i],dataset_id:i===3?FAVV_SMILEY_ID:FAVV_OPERATOR_ID,...(unsupported?{unsupported}:{})};
}
async function snapshot(reader){
  const r=await reader.json(PATH);
  if(r?.version!==3||r.reference_date!==DATE||r.report_sha256!=="8efaec763eec63bc15910dec93d7fce3cfe798a274b00f60574781a0ff958540"||!Array.isArray(r.fields)||JSON.stringify(r.fields)!==JSON.stringify(FIELDS)||!r.municipalities||!r.coverage||!r.sources?.operators||!r.sources?.smiley||!r.baseline_coverage||r.previous_snapshot?.version!==2||r.additional_locality_references?.length!==2||r.locality_reference?.sha256!=="186bbf6975df08cfc71f2dddc3d98cac4e1da23b63181640c148a2422fe835e0")return null;
  return r;
}
// Default search evidence is scoped to the requested measure. The full
// immutable snapshot remains accessible without copying it into every answer.
function provenance(r,reader,id,{detail=false}={}){
  const key=id===FAVV_SMILEY_ID?"smiley":"operators";
  const base={snapshot_version:r.version,reference_date:r.reference_date,audited_at:r.audited_at,
    validation_run:r.validation_run,report_sha256:r.report_sha256,snapshot_url:reader.origin+PATH,
    sources:{[key]:r.sources[key]},source_terms:r.source_terms,
    geography_source:{source_page:r.geography_source.source_page,licence:r.geography_source.licence,sha256:r.geography_source.sha256},
    refnis_reference:{boundaries:r.refnis_reference.boundaries},
    locality_reference:{publisher:r.locality_reference.publisher,edition:r.locality_reference.edition,source_page:r.locality_reference.source_page},
    processing:"Candidate geography: exact postcode, municipality/RSZ locality or official NIS6 parent, province; one municipality per raw ID. Not CBE/address identity.",
    additional_reference_summary:"French RSZ 2025/2 and Statbel NIS6 2025; full methods in snapshot.",
    evidence_note:"Full source hashes, terms, attribution and method in snapshot_url."};
  if(!detail)return base;
  // get_dataset also returns relationship evidence for the three files.
  return {...base,geography_source:{...base.geography_source,licence_url:r.geography_source.licence_url,attribution:r.geography_source.attribution},
    refnis_reference:{...base.refnis_reference,sha256:r.refnis_reference.sha256},
    locality_reference:{...base.locality_reference,sha256:r.locality_reference.sha256,reuse_terms_url:r.locality_reference.reuse_terms_url},
    baseline_coverage:{operator_entity_resolution:r.baseline_coverage.operator_entity_resolution,smiley_entity_resolution:r.baseline_coverage.smiley_entity_resolution}};
}
function measureCoverage(r,measure){
  const c=r.coverage;
  if(measure===FIELDS[3]||measure===FIELDS[4])return {smiley_entity_resolution:c.smiley_entity_resolution,...(measure===FIELDS[4]?{smiley_operator_geo_overlap:c.smiley_operator_geo_overlap,operator_entity_resolution:c.operator_entity_resolution}:{})};
  return {operator_entity_resolution:c.operator_entity_resolution,...(measure===FIELDS[1]?{operator_row_resolution:c.operator_row_resolution}:{})};
}
function measureNote(measure){
  return "Observed resolved subset; not a complete municipal population or a current live count. Null means no verified count, not zero. "+(measure===FIELDS[2]?"Organisation identifiers can overlap between municipalities; not verified enterprises.":measure===FIELDS[3]||measure===FIELDS[4]?"Smiley is certification, not inspection; no eligible denominator for a rate.":"Raw operator identifiers are not verified establishments.");
}
export async function favvMunicipalMetadata(reader,id,selectedUrl){
  if(![FAVV_OPERATOR_ID,FAVV_SMILEY_ID].includes(id))return null;
  const r=await snapshot(reader);if(!r||r.sources[id===FAVV_OPERATOR_ID?"operators":"smiley"].url!==selectedUrl)return null;
  return {status:"dated_partial_municipal_snapshot",...provenance(r,reader,id,{detail:true}),coverage:{operator_entity_resolution:r.coverage.operator_entity_resolution,smiley_entity_resolution:r.coverage.smiley_entity_resolution,smiley_operator_geo_overlap:r.coverage.smiley_operator_geo_overlap},municipalities_with_candidate_counts:Object.keys(r.municipalities).length,measures:id===FAVV_OPERATOR_ID?FIELDS.slice(0,3):FIELDS.slice(3),discovery_examples:id===FAVV_OPERATOR_ID?["FAVV operator IDs in Gent","FAVV activity rows in Zottegem"]:["FAVV Smiley IDs in Gent"],note:r.note};
}
export async function favvMunicipalObservation(reader,intent){
  const selection={requested_place:intent.place,requested_date:intent.date,measure:intent.measure,dataset_id:intent.dataset_id};
  if(intent.unsupported)return {...selection,status:intent.unsupported,available_reference_date:DATE,note:"Use one municipality and the dated snapshot. Current, comparative and qualified populations are not established."};
  const r=await snapshot(reader);
  if(!r)return {...selection,status:"snapshot_unavailable"};
  if(intent.date&&intent.date!==DATE)return {...selection,status:"reference_date_not_supported",available_reference_date:DATE,note:"Only the dated stock snapshot is verified, not an annual, historical or current total."};
  const p=await reviewedSearchPlace(reader,intent.place);
  if(!p||p.type!=="municipality"||p.merged_from)return {...selection,status:"municipality_not_established",...(p?{place:p}:{}),note:"Only current 2025-boundary municipalities can be selected. Former municipalities, provinces and regions are not substituted."};
  const v=Object.hasOwn(r.municipalities,p.nis_code)?r.municipalities[p.nis_code]:null;
  const i=FIELDS.indexOf(intent.measure);
  if(!Array.isArray(v)||v.length!==FIELDS.length||!v.every(x=>x===null||Number.isSafeInteger(x)&&x>=0)||i<0||v[i]===null)return {...selection,place:p,status:"no_verified_count",...provenance(r,reader,intent.dataset_id),note:measureNote(intent.measure)};
  return {...selection,place:p,status:"verified_partial_snapshot_count",count:v[i],unit:i===1?"activity rows":"raw identifiers",complete_municipal_population:false,coverage:measureCoverage(r,intent.measure),...provenance(r,reader,intent.dataset_id),note:measureNote(intent.measure)};
}
