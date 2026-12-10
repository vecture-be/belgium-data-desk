// Flemish Codex version metadata adapter, isolated from the public Worker.
// Source: https://codex.vlaanderen.be/apireleasenotes.aspx and live audit 48649863288.
// The observed consecutive versions end on the day before the next start.
// An open end denotes no recorded end, not a guarantee of continued legal force.
import { selectArticleVersionMetadata } from "./legislation.mjs";

const origin="https://codex.opendata.api.vlaanderen.be";
const conditionNames=new Set([
  "DateToBeDeterminedByFlemishGovernment","DateToBeDeterminedByMinister",
  "DateDependentOnExternalEvent","TenDaysAfterPublicationInBelgianOfficialGazette",
  "TenDaysAfterPublicationModifiedVersionInBelgianOfficialGazette",
  "DateOfPublicationInBelgianOfficialGazette","DateOfPublicationModifiedVersionInBelgianOfficialGazette",
  "DateToBeDeterminedByKing"
]);
const magicDays=new Set(["2099-12-31","2100-01-01","2899-12-31","2900-01-01","2999-12-31","3000-01-01"]);
const dateFields=["StartDatum","EindDatum","StartDatumConditie","EindDatumConditie"];
const nativeId=value=>Number.isSafeInteger(value)&&value>0;
const day=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const calendarDay=value=>{
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0+)?)?$/.test(value))return null;
  const d=value.slice(0,10);return day(d)?d:null;
};
const nextDay=value=>{
  const d=new Date(value+"T00:00:00Z");
  d.setUTCDate(d.getUTCDate()+1);
  const result=d.toISOString().slice(0,10);
  return day(result)?result:null;
};

function boundary(row, side){
  const field=side==="start"?"StartDatum":"EindDatum", condition=row[field+"Conditie"], raw=row[field];
  if(conditionNames.has(condition))return {kind:"conditional",condition};
  // Unknown/missing conditions must not turn a sentinel into a calendar date.
  if(condition!=="SpecifiedDate")return {kind:"unknown"};
  if(raw===null&&side==="end")return {kind:"open"};
  const d=calendarDay(raw);
  if(!d||magicDays.has(d))return {kind:"unknown"};
  if(side==="start")return {kind:"date",day:d};
  const exclusive=nextDay(d);
  return exclusive?{kind:"date",day:exclusive}:{kind:"unknown"};
}

export function normalizeCodexVersionList(article, envelope, {observedOn,sha256=null}={}){
  if(!nativeId(article)||!day(observedOn))throw new TypeError("Invalid article identity or evidence date");
  if(!envelope||!Number.isSafeInteger(envelope.TotaalAantal)||envelope.TotaalAantal<0||
    !Array.isArray(envelope.ResultatenLijst)||envelope.ResultatenLijst.length>envelope.TotaalAantal)throw new TypeError("Invalid Codex version-list envelope");
  const articleId="be:flemish-codex:article:"+article;
  const url=origin+"/api/WetgevingArtikel/"+article+"/Versies";
  const ids=new Set();
  const versions=envelope.ResultatenLijst.map(row=>{
    if(!row||!nativeId(row.Id)||ids.has(row.Id))throw new TypeError("Invalid or duplicate version ID");
    if(row.WetgevingArtikelId!=null&&row.WetgevingArtikelId!==article)throw new TypeError("Article identity mismatch");
    ids.add(row.Id);
    const start=boundary(row,"start"),end=boundary(row,"end");
    if(start.kind==="date"&&end.kind==="date"&&start.day>=end.day)throw new RangeError("Reversed source interval");
    const sourceDates=Object.fromEntries(dateFields.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
    return {id:"be:flemish-codex:article-version:"+row.Id,articleId,nativeVersionId:row.Id,
      language:"nl",start,end,sourceDates,articleNumber:row.ArtikelNummer??null,articleType:row.ArtikelType??null,
      source:{publisher:"Vlaamse Codex",url,observedOn,sha256,representation:"version_list_metadata"}};
  });
  return {articleId,nativeArticleId:article,reportedTotal:envelope.TotaalAantal,versions,
    dateConvention:"inclusive_source_end_to_exclusive_internal_end",
    sourceCoverage:"publisher_list_only",historicalVersioningSince:"2006-06-01"};
}

// Normalized metadata may be serialized, cached or passed by a caller. Recheck
// derived boundaries and identities against the original source fields at use.
function validateCodexVersion(version, expectedArticleId){
  if(!version||!nativeId(version.nativeVersionId)||
    version.id!=="be:flemish-codex:article-version:"+version.nativeVersionId||
    version.articleId!==expectedArticleId||version.language!=="nl"||
    !version.sourceDates||typeof version.sourceDates!=="object")throw new TypeError("Inconsistent Codex version identity");
  for(const side of ["start","end"]){
    const expected=boundary(version.sourceDates,side),actual=version[side];
    if(!actual||actual.kind!==expected.kind||
      actual.day!==expected.day||actual.condition!==expected.condition)
      throw new TypeError("Inconsistent derived Codex boundary");
  }
}

export function selectCodexVersion(list, asOf){
  if(!list||!Array.isArray(list.versions)||!day(asOf)||!nativeId(list.nativeArticleId)||
    list.articleId!=="be:flemish-codex:article:"+list.nativeArticleId)throw new TypeError("Invalid Codex list or date");
  for(const version of list.versions)validateCodexVersion(version,list.articleId);
  // Earlier versions can exist, but the publisher only promises version tracking
  // for amendments published from 1 June 2006. Do not select as historical truth.
  if(asOf<"2006-06-01")return {status:"historical_coverage_unverified",day:asOf};
  return {...selectArticleVersionMetadata(list.versions,asOf,{reportedTotal:list.reportedTotal}),
    legalForce:"not_established",sourceCoverage:list.sourceCoverage};
}

// Only accept exact text fetched by the selected version ID and matching all
// date fields. The detail endpoint may omit parent article ID; association
// then rests on the validated version-list membership, not on title equality.
export function attachCodexVersionDetail(version, detail, {observedOn,sha256=null}={}){
  if(!version||!nativeId(version.nativeVersionId)||!day(observedOn)||!detail||
    detail.Id!==version.nativeVersionId||typeof detail.Tekst!=="string"||!detail.Tekst.trim())throw new TypeError("Incomplete or mismatched version detail");
  if(typeof version.articleId!=="string"||!/^be:flemish-codex:article:[1-9][0-9]*$/.test(version.articleId))throw new TypeError("Invalid Codex article identity");
  validateCodexVersion(version,version.articleId);
  if(detail.WetgevingArtikelId!=null&&version.articleId!=="be:flemish-codex:article:"+detail.WetgevingArtikelId)throw new TypeError("Detail parent article mismatch");
  for(const key of dateFields){
    if(!Object.hasOwn(version.sourceDates,key)||!Object.hasOwn(detail,key)||version.sourceDates[key]!==detail[key])
      throw new TypeError("Version list/detail date evidence mismatch");
  }
  return {...version,text:detail.Tekst,textRepresentation:"publisher_Tekst_exact",
    source:{publisher:"Vlaamse Codex",url:origin+"/api/WetgevingArtikelVersie/"+version.nativeVersionId,
      observedOn,sha256,listSource:version.source,representation:"consolidated_article_version",notOfficialGazette:true}};
}
