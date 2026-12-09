// Publisher README reviewed 2026-12-09; SHA-256 of exact downloaded bytes.
// Source fields are positional and headerless. Do not normalize site IDs to
// numbers, mix vehicle types/directions or identify old internal IDs with
// current EcoCounter IDs.
export const AWV_SCHEMA_SOURCE="https://opendata.apps.mow.vlaanderen.be/fietstellingen/README.md";
export const AWV_SCHEMA_SHA="f33c595ffaca371e29c0c2951e171bf5848bab99550dbe6aca67af1db9956b67";
export const AWV_SCHEMA_DATE="2026-12-09";
export const AWV_CUTOVER="2026-07";
export const AWV_FIELDS={
  observations:["site_id","richting","type","van","tot","aantal"],
  sites:["site_id","site_nr","long","lat","naam","domein","wegnr","district","gemeente","interval","datum_van"],
  directions:["site_id","richting","naam"]
};
const DIRECTIONS=new Set(["IN","OUT","IN/OUT"]);
const TYPES=new Set(["VOETGANGERS","FIETSERS","PAARDEN","AUTOS","BUSSEN","MINIBUSSEN","NIET GEDEFINIEERD","MOTORFIETSEN","KAYAKS"]);
const idOk=s=>/^\d+$/.test(String(s??""));
const integer=s=>/^\d+$/.test(String(s??""))&&Number.isSafeInteger(Number(s));
const timestamp=s=>{
  const m=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?$/.exec(String(s??""));
  if(!m)return null;
  const stamp=m[1]+"T"+m[2]+"."+String(m[3]||"").padEnd(3,"0")+"Z",wall=Date.parse(stamp);
  if(!Number.isFinite(wall)||new Date(wall).toISOString()!==stamp)return null;
  return {wall,day:m[1],month:m[1].slice(0,7),hour:Number(m[2].slice(0,2))};
};
// Belgium follows the EU DST rules throughout the listed archive (2019+).
// Wall-clock labels deliberately have no UTC offset in the publisher CSV.
// At the autumn transition the 02:00 hour is ambiguous; retain duplicates
// and never claim an exact UTC key or deduplicate by local timestamp alone.
const lastSunday=(year,month)=>{const d=new Date(Date.UTC(year,month,0));return d.toISOString().slice(0,8)+String(d.getUTCDate()-d.getUTCDay()).padStart(2,"0")};
function localClock(t){
  const y=Number(t.day.slice(0,4)),spring=lastSunday(y,3),fall=lastSunday(y,10);
  if(t.day===spring&&t.hour===2)return "spring_nonexistent_label";
  if(t.day===fall&&t.hour===2)return "autumn_ambiguous_label";
  return "ordinary";
}
export function awvSchema(role,month=null){
  if(!Object.hasOwn(AWV_FIELDS,role))return null;
  return {source:AWV_SCHEMA_SOURCE,reviewed_on:AWV_SCHEMA_DATE,documentation_sha256:AWV_SCHEMA_SHA,header_present:false,fields:[...AWV_FIELDS[role]],role,
    ...(role==="observations"?{timezone:"Europe/Brussels",timestamp_kind:"local_wall_clock_without_offset",site_id_namespace:month?(month<AWV_CUTOVER?"pre_2026_07_internal_sequence":"ecocounter_site_id"):"changes_at_cutover",site_id_cutover:AWV_CUTOVER,
      direction_values:[...DIRECTIONS],count_types:[...TYPES],note:"Count type must be selected explicitly; IN/OUT may be a combined direction, not an additional disjoint stream. Repeated local times in the autumn transition are documented; do not deduplicate them. Earlier internal IDs cannot be joined to the current EcoCounter IDs without a dated mapping."}:{note:"Current reference snapshot; historical applicability is not established by the current file alone."})};
}
export function inspectAwvObservation(values,month){
  if(values.length!==6)return {shape:false,issues:["field_count"]};
  const [site,direction,type,from,to,count]=values;
  const a=timestamp(from),b=timestamp(to),issues=[];
  if(!idOk(site))issues.push("site_id");
  if(!DIRECTIONS.has(direction))issues.push("direction");
  if(!TYPES.has(type))issues.push("count_type");
  if(!a||!b)issues.push("timestamp");
  const countState=count===""?"blank":integer(count)?"nonnegative_integer":"invalid";
  if(countState==="invalid")issues.push("count");
  if(a&&a.month!==month)issues.push("start_outside_partition");
  const [year,mon]=String(month||"").split("-").map(Number),endBoundary=Date.UTC(year,mon,1);
  if(b&&Number.isFinite(endBoundary)&&b.wall>endBoundary)issues.push("end_outside_partition");
  const clock=a&&b?[localClock(a),localClock(b)]:[];
  const dst=clock.some(c=>c!=="ordinary");
  const wallMinutes=a&&b?(b.wall-a.wall)/60000:null;
  // A wall-clock difference is NOT an elapsed-duration claim when an
  // interval touches a transition. A spring jump can have no 02:xx labels.
  const springJump=a&&b&&a.day===lastSunday(Number(a.day.slice(0,4)),3)&&a.hour===1&&b.hour===3;
  const transition=dst||springJump;
  if(wallMinutes!==null&&!transition&&wallMinutes<=0)issues.push("nonpositive_interval");
  if(clock.includes("spring_nonexistent_label"))issues.push("nonexistent_local_label");
  return {shape:true,issues,countState,zero:countState==="nonnegative_integer"&&Number(count)===0,site,direction,type,from,to,fromWall:a?.wall,toWall:b?.wall,wallMinutes,transition,ambiguous:clock.includes("autumn_ambiguous_label")};
}
export function createAwvObservationAudit(month,{maxKeys=20000}={}){
  const issueCounts={},directions=new Set(),types=new Set(),sites=new Set(),wallDurations=new Map(),keys=new Set();
  let records=0,validShape=0,blanks=0,zeros=0,invalid=0,ambiguous=0,transition=0,duplicateLabels=0,keyBudgetExceeded=false,earliest=null,latest=null,earliestWall=Infinity,latestWall=-Infinity;
  return {observe(values){
    records++;const v=inspectAwvObservation(values,month);
    for(const k of v.issues)issueCounts[k]=(issueCounts[k]||0)+1;
    if(v.issues.length)invalid++;else validShape++;
    if(!v.shape)return;
    if(v.countState==="blank")blanks++;if(v.zero)zeros++;
    if(v.ambiguous)ambiguous++;if(v.transition)transition++;
    if(idOk(v.site))sites.add(v.site);
    if(DIRECTIONS.has(v.direction))directions.add(v.direction);
    if(TYPES.has(v.type))types.add(v.type);
    if(v.issues.length)return;
    if(v.fromWall<earliestWall){earliest=v.from;earliestWall=v.fromWall}if(v.toWall>latestWall){latest=v.to;latestWall=v.toWall}
    if(!v.transition&&v.wallMinutes!==null)wallDurations.set(v.wallMinutes,(wallDurations.get(v.wallMinutes)||0)+1);
    const key=JSON.stringify([v.site,v.direction,v.type,v.fromWall,v.toWall]);
    if(keys.has(key)){if(!v.ambiguous)duplicateLabels++}
    else if(keys.size<maxKeys)keys.add(key);else keyBudgetExceeded=true;
  },result({wholeFile=false}={}){
    return {scope:wholeFile?"whole_partition":"bounded_prefix",records_checked:records,records_conforming:validShape,records_with_issues:invalid,
      ...(invalid?{issues:issueCounts}:{}),blank_count_fields:blanks,explicit_zero_count_fields:zeros,
      distinct_site_ids_in_checked_rows:sites.size,directions_seen:[...directions].sort(),count_types_seen:[...types].sort(),
      ...(earliest?{earliest_start_label:earliest,latest_end_label:latest}:{}),
      ordinary_wall_interval_minutes:[...wallDurations.entries()].sort((a,b)=>a[0]-b[0]).slice(0,8).map(([minutes,records])=>({minutes,records})),
      dst_transition_records:transition,ambiguous_autumn_records:ambiguous,non_dst_repeated_local_keys:duplicateLabels,duplicate_check_complete:!keyBudgetExceeded,...(keyBudgetExceeded?{duplicate_note:"Key budget reached; repeated non-DST key count is a lower bound."}:{}),
      note:"Checks describe only parsed records, not counter uptime, completeness of all expected intervals or official reporting eligibility. Blank counts are not zero; local autumn labels may repeat legitimately."};
  }};
}
export function inspectAwvReference(values,role){
  const fields=AWV_FIELDS[role];
  if(!fields||role==="observations"||values.length!==fields.length)return ["field_count"];
  const issues=[];
  if(!idOk(values[0]))issues.push("site_id");
  if(role==="sites"){
    if(!idOk(values[1]))issues.push("site_nr");
    for(const [i,limit] of [[2,180],[3,90]])if(values[i]===""||!Number.isFinite(Number(values[i]))||Math.abs(Number(values[i]))>limit)issues.push(i===2?"longitude":"latitude");
    if(!integer(values[9])||Number(values[9])<=0)issues.push("interval");
    if(values[10]&&!timestamp(values[10]+" 00:00:00"))issues.push("first_measurement_date");
  }else if(!DIRECTIONS.has(values[1]))issues.push("direction");
  return issues;
}
