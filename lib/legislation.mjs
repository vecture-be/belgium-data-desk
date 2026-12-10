// Isolated legislative research primitives. No production imports or network calls.
// Intervals are [start,end); adapters must explicitly convert publisher end-date semantics.
// A match describes the supplied versions, not a guarantee of legal force or complete coverage.
function validDay(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
}

function validateBoundary(boundary, side) {
  if (!boundary || !["date","open","conditional","unknown"].includes(boundary.kind)) throw new TypeError("Invalid version boundary");
  if (boundary.kind === "date" && !validDay(boundary.day)) throw new TypeError("Invalid boundary date");
  if (boundary.kind === "open" && side === "start") throw new TypeError("An open end is not a known start");
  if (boundary.kind === "conditional" && (typeof boundary.condition !== "string" || !boundary.condition.trim())) throw new TypeError("Missing date condition");
}

function validateVersion(v, requireText=true) {
  if (!v || typeof v.articleId !== "string" || !v.articleId || typeof v.id !== "string" || !v.id || !["nl","fr","de","en"].includes(v.language) || (requireText && (typeof v.text !== "string" || !v.text.trim())) || !v.source?.url || !validDay(v.source.observedOn)) throw new TypeError("Incomplete article version evidence");
  validateBoundary(v.start,"start"); validateBoundary(v.end,"end");
  if (v.start.kind === "date" && v.end.kind === "date" && v.start.day >= v.end.day) throw new RangeError("Empty or reversed interval");
}

function selectVersion(versions, day, requireText) {
  if (!validDay(day)) throw new TypeError("Expected a valid ISO calendar date");
  if (!Array.isArray(versions)) throw new TypeError("Expected an array of article versions");
  const definite=[], possible=[], ids=new Set();
  for (const v of versions) {
    validateVersion(v, requireText);
    if (v.articleId !== versions[0].articleId || v.language !== versions[0].language) throw new TypeError("Mixed article or language");
    if (ids.has(v.id)) throw new TypeError("Duplicate version ID");
    ids.add(v.id);
    if (v.start.kind === "date" && day < v.start.day) continue;
    if (v.end.kind === "date" && day >= v.end.day) continue;
    if (v.start.kind === "date" && ["date","open"].includes(v.end.kind)) definite.push(v);
    else possible.push(v);
  }
  if (definite.length > 1) return {status:"conflict", day, candidates:[...definite,...possible].map(v=>v.id)};
  if (possible.length) return {status:"indeterminate", day, candidates:[...definite,...possible].map(v=>v.id)};
  if (!definite.length) return {status:"not_found_in_supplied_versions",day};
  return {status:"matched",day,version:definite[0]};
}

export function selectArticleVersion(versions, day) {
  return selectVersion(versions, day, true);
}

// Source version lists contain temporal metadata, not necessarily article text.
// Select on the whole reported list before fetching exact text for the selected
// ID; missing text for an unrelated version must not change temporal selection.
// A matching count corroborates the supplied list only, not historical coverage.
export function selectArticleVersionMetadata(versions, day, {reportedTotal=null}={}) {
  if(reportedTotal!==null&&(!Number.isSafeInteger(reportedTotal)||reportedTotal<0))throw new TypeError("Invalid reported version count");
  const selection=selectVersion(versions,day,false);
  if(reportedTotal!==null&&reportedTotal<versions.length)throw new RangeError("Version count smaller than supplied list");
  const listCoverage=reportedTotal===null?"unverified":reportedTotal===versions.length?"reported_count_matched":"partial";
  if(listCoverage!=="reported_count_matched"&&["matched","not_found_in_supplied_versions"].includes(selection.status)){
    return {status:"indeterminate_coverage",day,listCoverage,reportedTotal,suppliedCount:versions.length,
      candidates:selection.version?[selection.version.id]:[]};
  }
  return {...selection,listCoverage,reportedTotal,suppliedCount:versions.length};
}

export function compareArticleVersions(before, after) {
  validateVersion(before); validateVersion(after);
  if (before.articleId !== after.articleId || before.language !== after.language) throw new TypeError("Compare the same article and language");
  if (before.id === after.id && before.text !== after.text) throw new TypeError("Conflicting text for one version ID");
  return {articleId:before.articleId,language:before.language,status:before.text === after.text?"unchanged":"changed",before:{id:before.id,text:before.text,source:before.source,start:before.start,end:before.end},after:{id:after.id,text:after.text,source:after.source,start:after.start,end:after.end}};
}

function tokenize(value) {
  return String(value).normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function searchDossiers(records, query, {jurisdiction,limit=20}={}) {
  if (typeof query !== "string" || query.length > 300 || !Number.isInteger(limit) || limit<1 || limit>50) throw new TypeError("Invalid query or limit");
  const words=[...new Set(tokenize(query))];
  if (!words.length) return [];
  const exact=query.trim().toUpperCase().replace(/^DOC\s+/,"").replace(/\s+/g,"");
  const matches=[];
  for (const record of records) {
    if (jurisdiction && record.jurisdiction !== jurisdiction) continue;
    const aliases=(record.identifiers??[]).map(x=>x.toUpperCase().replace(/\s+/g,""));
    const tokens=new Set(tokenize([...Object.values(record.labels??{}),...(record.keywords??[]),...(record.identifiers??[])].join(" ")));
    const score=aliases.includes(exact)?1000:words.every(w=>tokens.has(w))?words.length:0;
    if (score) matches.push({record,score});
  }
  return matches.sort((a,b)=>b.score-a.score||(a.record.id<b.record.id?-1:a.record.id>b.record.id?1:0)).slice(0,limit).map(x=>x.record);
}
