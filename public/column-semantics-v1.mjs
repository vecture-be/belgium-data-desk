// Semantic column hints: names and existing key evidence, never numeric coercion.
const label=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
export function identifierKind(name){
  const n=label(name);
  if(!n||/\b(?:omschrijving|description|beschrijving|libelle|bezeichnung|label|count|aantal|nombre|anzahl)\b/.test(n)||/\bnumber of\b/.test(n))return null;
  if(/^(?:cd |ref )?(?:year|jaar|annee|jahr|month|maand|mois|monat|week|semaine|quarter|kwartaal|trimestre)$/.test(n))return null;
  if(/\b(?:postcode|post code|postal code|code postal|postleitzahl|plz|zip code)\b/.test(n))return "postal_code";
  if(/\b(?:nis|refnis|ins|gemeentecode|code ins)\b/.test(n))return "geography_code";
  if(/\b(?:ondernemingsnummer|onderneming nummer|numero d entreprise|enterprise number|company registration number|unternehmensnummer|kbo|bce|cbe)\b/.test(n))return "enterprise_identifier_candidate";
  if(/\b(?:vestigingsnummer|vestigingseenheidsnummer|numero d unite d etablissement|establishment unit number|establishment number)\b/.test(n))return "establishment_identifier_candidate";
  if(/^(?:wijk|district|quartier|buurt)(?:code|nr|nummer|id)$/.test(n)||/^(?:externalcode|externalid|zoneid)$/.test(n))return "identifier";
  if(/\b(?:id|identifier|identifiant|identificatie|identifikator|uniek nr|unique id|numero unique|nr|nummer|numero|huisnr|hausnummer|house number)\b/.test(n))return "identifier";
  if(/\b(?:code|cd|nace|pap id|lap id)\b/.test(n))return "classification_or_reference_code";
  return null;
}
export function isExtractionDateColumn(name){
  const n=label(name);
  return /^(?:datum vandaag|dat vandaag|vandaag|date du jour|heute|today|timestamp extract|extract timestamp|extraction date|date extraction|date d extraction|extractiedatum|datum extractie|export date|exportdatum|data extraction date)$/.test(n);
}
// A record refresh describes inventory maintenance, not the date of the
// underlying observation. Match explicit labels only.
export function isRefreshDateColumn(name){
 return /^(?:date refreshed|refreshed date|last refreshed|refresh date|date refresh|date de rafraichissement|datum vernieuwd|vernieuwingsdatum|last refresh date)$/.test(label(name));
}
// Calendar date only, not a local-time or timezone assertion.
export function calendarDay(value){
  const s=String(value??"").trim();
  const iso=/^(\d{4})([-/])(\d{2})\2(\d{2})(?:[T ]|$)/.exec(s);
  const local=!iso&&/^(\d{2})([/.-])(\d{2})\2(\d{4})(?:[T ]|$)/.exec(s);
  const parts=iso?[iso[1],iso[3],iso[4]]:local?[local[4],local[3],local[1]]:null;
  if(!parts||+parts[0]<1800||+parts[0]>2100)return null;
  const day=parts.join("-"),date=new Date(day+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day?day:null;
}
export function semanticColumn(column,textType="string"){
  const kind=identifierKind(column.name)||({nis_code:"geography_code",postcode:"postal_code",enterprise_number:"enterprise_identifier_candidate"}[column.key?.kind])||(column.role==="identifier"?"identifier":null);
  if(!kind&&isRefreshDateColumn(column.name))return {...column,semantic_role:"record_refresh_timestamp",semantic_basis:"column_label"};
  if(!kind)return isExtractionDateColumn(column.name)?{...column,semantic_role:"extraction_timestamp",semantic_basis:"column_label"}:column;
  const out={...column,role:"identifier",semantic_kind:kind,semantic_basis:identifierKind(column.name)?"column_label":"recorded_key_evidence",type:textType};
  if(column.type!==textType)out.lexical_type=column.lexical_type||column.type;
  // Ranges of codes and identifiers are not ranges of a measurement.
  delete out.min;delete out.max;delete out.from;delete out.to;delete out.observed_years;
  return out;
}
