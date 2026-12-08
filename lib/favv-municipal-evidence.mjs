// Narrow reviewed observations for the existing dataset discovery contract.
// No arbitrary query, guessed population, live claim or inferred zero.
import {reviewedSearchPlace} from "../statbel.mjs";
const PATH="/relationships/favv-municipalities-2026-12-07.json";
const DATE="2026-12-07";
export const FAVV_OPERATOR_ID="national:favv-afsca-operators",FAVV_SMILEY_ID="national:afsca-smiley";
const FIELDS=["distinct_raw_operator_ids","activity_rows_for_resolved_operator_ids","distinct_raw_organisation_ids","distinct_raw_smiley_ids","raw_smiley_ids_matching_operator_and_municipality"];
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function favvMunicipalIntent(q){
  // Require the agency, explicit count/grain, and a named place. Never
  // silently substitute all operators for restaurants, inspection results,
  // or certification uptake. Only a single date/stock snapshot is supported.
  const text=fold(q).replace(/[?!.]+$/,"").trim();
  const m=/^(?:how many |number of |count of |aantal |nombre (?:d['’]|de )|anzahl (?:der )?)?(favv|afsca|fasfc) (operator ids|operators|operatoren|operateurs|betriebe|activity rows|activiteitsrijen|lignes d'activite|organisation ids|organisatie ids|smiley ids|smileys)(?: (?:in|of|van|de|a|en)) (.+)$/.exec(text);
  if(!m)return null;
  let place=m[3],date=null;
  const dated=/^(.+?) (?:as of |on |op |au |am )?(\d{4}-\d{2}-\d{2}|\d{4})$/.exec(place);
  if(dated){place=dated[1];date=dated[2]}
  if(/\b(?:and|or|en|et|und|vs|versus|per|by|par|naar|excluding|except|without|zonder|sauf|hors|since|from|until|between|rate|ratio|percentage|current|latest|today|vandaag|aujourd hui|heute|restaurants?|retail|inspections?|controles?|certified)\b/.test(place))return null;
  const i=/smiley/.test(m[2])?3:/activity rows|activiteitsrijen|lignes d'activite/.test(m[2])?1:/organisation|organisatie/.test(m[2])?2:0;
  return {place,date,measure:FIELDS[i],dataset_id:i===3?FAVV_SMILEY_ID:FAVV_OPERATOR_ID};
}
async function snapshot(reader){
  const r=await reader.json(PATH);
  if(r?.version!==1||r.reference_date!==DATE||r.report_sha256!=="ce2f3cdf06ffb5bb6db6eb861ebfd6f03cf98cdfca1462f85eead8b949571abe"||!Array.isArray(r.fields)||JSON.stringify(r.fields)!==JSON.stringify(FIELDS)||!r.municipalities||!r.coverage||!r.sources?.operators||!r.sources?.smiley)return null;
  return r;
}
function provenance(r,reader){return{reference_date:r.reference_date,audited_at:r.audited_at,validation_run:r.validation_run,report_sha256:r.report_sha256,snapshot_url:reader.origin+PATH,sources:r.sources,source_terms:r.source_terms,geography_source:r.geography_source,refnis_reference:r.refnis_reference,processing:r.processing};}
export async function favvMunicipalMetadata(reader,id,selectedUrl){
  if(![FAVV_OPERATOR_ID,FAVV_SMILEY_ID].includes(id))return null;
  const r=await snapshot(reader);if(!r||r.sources[id===FAVV_OPERATOR_ID?"operators":"smiley"].url!==selectedUrl)return null;
  return {status:"dated_partial_municipal_snapshot",...provenance(r,reader),coverage:r.coverage,municipalities_with_candidate_counts:Object.keys(r.municipalities).length,measures:id===FAVV_OPERATOR_ID?FIELDS.slice(0,3):FIELDS.slice(3),discovery_examples:id===FAVV_OPERATOR_ID?["FAVV operator IDs in Gent","FAVV activity rows in Zottegem"]:["FAVV Smiley IDs in Gent"],note:r.note};
}
export async function favvMunicipalObservation(reader,intent){
  const selection={requested_place:intent.place,requested_date:intent.date,measure:intent.measure,dataset_id:intent.dataset_id};
  const r=await snapshot(reader);
  if(!r)return {...selection,status:"snapshot_unavailable"};
  if(intent.date&&intent.date!==DATE)return {...selection,status:"reference_date_not_supported",available_reference_date:DATE,note:"Only the dated stock snapshot is verified, not an annual, historical or current total."};
  const p=await reviewedSearchPlace(reader,intent.place);
  if(!p||p.type!=="municipality"||p.merged_from)return {...selection,status:"municipality_not_established",...(p?{place:p}:{}),note:"Only current 2025-boundary municipalities can be selected. Former municipalities, provinces and regions are not substituted."};
  const v=Object.hasOwn(r.municipalities,p.nis_code)?r.municipalities[p.nis_code]:null;
  const i=FIELDS.indexOf(intent.measure);
  if(!Array.isArray(v)||v.length!==FIELDS.length||!v.every(x=>x===null||Number.isSafeInteger(x)&&x>=0)||i<0||v[i]===null)return {...selection,place:p,status:"no_verified_count",...provenance(r,reader),note:r.note};
  return {...selection,place:p,status:"verified_partial_snapshot_count",count:v[i],unit:"raw identifier count or activity rows as specified",complete_municipal_population:false,coverage:r.coverage,...provenance(r,reader),note:r.note};
}
