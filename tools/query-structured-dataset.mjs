// Immutable reviewed data only. No user-controlled path, URL, SQL, or live fetch.
import {defineTool} from "../lib/tool-contract.mjs";
const ROOT="/structured-data/property-counts/";
export const DATASET_IDS=Object.freeze(["national:NodeID671","national:NodeID674"]);
// Resolve only an exact arrondissement label/code in the reviewed archive.
// The municipality and the historical arrondissement are not interchangeable.
const areaLabel=v=>String(v??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/^arrondissement\s+(?:de\s+|d['’])?/,"").replace(/[^a-z0-9]+/g," ").trim();
const AREA_ALIASES=Object.freeze({ghent:"gent",antwerp:"antwerpen",brussels:"brussel hoofdstad"});
export async function reviewedDistrictArea(assets,label,year=null){
  const key=areaLabel(label);if(!key)return null;
  const manifest=await assets.json(ROOT+"manifest.json"),d=manifest?.datasets?.["national:NodeID674"];
  if(!d?.areas||year!=null&&(!Number.isInteger(year)||year<manifest.first_year||year>manifest.last_year))return null;
  const target=Object.hasOwn(AREA_ALIASES,key)?AREA_ALIASES[key]:key;
  const matches=Object.entries(d.areas).filter(([code,a])=>code===target||[a.name_nl,a.name_fr].some(name=>areaLabel(name)===target));
  if(matches.length!==1)return null;
  const [area,meta]=matches[0];
  return {area,area_name_nl:meta.name_nl,area_name_fr:meta.name_fr,...(year!=null?{year}:{}),
    note:"Historical arrondissement label/code from the reviewed snapshot; not a municipality or proof of a particular year/period/category observation."};
}
export async function structuredEvidence(assets,id){
  if(!DATASET_IDS.includes(id))return null;
  const manifest=await assets.json(ROOT+"manifest.json");
  const d=manifest?.datasets?.[id];
  if(!d)return null;
  return {tool:"query_structured_dataset",snapshot_version:manifest.version,inspected_on:manifest.inspected_on,
    measure:manifest.measure,unit:manifest.unit,periods:manifest.periods,scopes:manifest.scopes,
    geography:d.name==="national"?"Belgium":"43 arrondissements (REFNIS code required)",
    distributions:d.sources,distribution_comparison:d.comparison,
    note:"A reviewed immutable snapshot, not a live file check. Select xlsx, zip or compare explicitly; distributions can differ. The publisher's catalogue period is not overwritten by observed file coverage."};
}
// Discovery shares the analytical tool's actual row decoder. No inferred
// year coverage, implicit edition preference, or addition of overlapping periods.
export async function reviewedDistrictObservation(assets,{area,scope,year_from,year_to,period,edition}){
  const m=await assets.json(ROOT+"manifest.json");
  if(!m?.periods||!m?.datasets?.["national:NodeID674"]?.areas?.[area])return {status:"snapshot_unavailable"};
  const periods=period?[period]:m.periods;
  const coverage=[];
  for(const p of periods){
    const r=await tool.run(null,{dataset_id:"national:NodeID674",area,scope,year_from,year_to,period:p,edition:"compare"},{assets});
    if(r.error)return {status:"snapshot_unavailable",reason:r.error};
    coverage.push({period:p,years_requested:year_to-year_from+1,
      xlsx_observed_years:r.rows.filter(x=>x.xlsx!==null).map(x=>x.year),
      zip_observed_years:r.rows.filter(x=>x.zip!==null).map(x=>x.year),
      differing_years:r.rows.filter(x=>x.status==="different").map(x=>x.year)});
  }
  const years=year_to-year_from+1;
  const count=(c,e)=>e==="xlsx"?c.xlsx_observed_years.length:e==="zip"?c.zip_observed_years.length:new Set([...c.xlsx_observed_years,...c.zip_observed_years]).size;
  const relevant=coverage.some(c=>count(c,edition)>0);
  const status=!relevant?"no_matching_observations":!period||!edition?"selection_required":
    edition==="compare"?(coverage[0].xlsx_observed_years.length===years&&coverage[0].zip_observed_years.length===years?"complete_both_editions":"partial_edition_coverage"):
    count(coverage[0],edition)===years?"complete_selected_edition":"partial_selected_edition";
  return {status,area,scope,year_from,year_to,...(period?{period}:{}),...(edition?{edition}:{}),coverage,
    snapshot_version:m.version,inspected_on:m.inspected_on,
    note:"Exact published observation keys in each reviewed edition. A missing key is not zero. Periods overlap; do not sum annual, half-year and quarterly values. Coverage does not establish agreement between editions."};
}
const tool=defineTool({
  name:"query_structured_dataset",
  title:"Query reviewed structured Statbel tables",
  description:"Read exact transaction counts from reviewed, immutable official Statbel XLSX and ZIP editions for historical Belgian property sales. Supports catalogue IDs national:NodeID671 (Belgium) and national:NodeID674 (arrondissements); explicit edition xlsx, zip or compare, four property categories, one annual/half-year/quarter period per call, 1973–2018. Returns separate edition values, missing years, source hashes and observed distribution coverage. Does not mix editions, sum overlapping periods, estimate missing values, or query arbitrary files. Distinct from PDF-digitized historical_statistics; retrospective definitions and revisions may differ.",
  inputSchema:{type:"object",properties:{
    dataset_id:{type:"string",enum:DATASET_IDS,description:"Catalogue ID for national or district property sales."},
    edition:{type:"string",enum:["xlsx","zip","compare"],description:"Choose official Excel or ZIP text edition, or compare both separately. No preferred default."},
    scope:{type:"string",enum:["houses","apartments","villas","building_land"],description:"Official property category; villas here are the structured archive category, not necessarily PDF villas."},
    area:{type:"string",pattern:"^[0-9]{5}$",description:"Five-digit arrondissement REFNIS code, required for district; Belgium is 01000."},
    year_from:{type:"integer",minimum:1973,maximum:2018,description:"First year inclusive (default 1973)."},
    year_to:{type:"integer",minimum:1973,maximum:2018,description:"Last year inclusive (default 2018)."},
    period:{type:"string",enum:["Y","S1","S2","Q1","Q2","Q3","Q4"],description:"Y annual (default), S1/S2 halves, or Q1–Q4 quarters. One period per call."}
  },required:["dataset_id","edition","scope"],additionalProperties:false},
  source:{publisher:"Statbel",licence:"CC BY (publisher catalogue)",url:"https://statbel.fgov.be/en/open-data"},
  hosts:[],maxRequests:0,
  async run(client,args,{assets}){
    if(!DATASET_IDS.includes(args.dataset_id))return{error:"Choose one of the two reviewed catalogue IDs."};
    const m=await assets.json(ROOT+"manifest.json"),d=m?.datasets?.[args.dataset_id];
    if(!d)return{error:"The reviewed structured snapshot is not available."};
    const first=args.year_from??m.first_year,last=args.year_to??m.last_year,period=args.period??"Y";
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<m.first_year||last>m.last_year||first>last)return{error:"Choose a valid inclusive year range."};
    if(!m.periods.includes(period)||!Object.hasOwn(m.scopes,args.scope))return{error:"scope must be "+Object.keys(m.scopes).join(", ")+"; period must be "+m.periods.join(", ")+"."};
    if(!["xlsx","zip","compare"].includes(args.edition))return{error:"Give edition: 'xlsx' or 'zip' for one of Statbel's two published files, or 'compare' for both side by side. They differ for some areas and years, so none is chosen for you."};
    let area=args.area??(d.name==="national"?"01000":null);
    if(typeof area==="string"&&!/^\d{5}$/.test(area)&&d.name==="district")area=(await reviewedDistrictArea(assets,area))?.area??null;
    if(typeof area!=="string"||!/^\d{5}$/.test(area)||!Object.hasOwn(d.areas,area))return{error:d.name==="district"?"Choose an arrondissement by name or REFNIS code: "+Object.entries(d.areas).map(([c,a])=>a.name_nl.replace(/^ARRONDISSEMENT\s+/i,"")+" "+c).join(", ")+".":"This national dataset only covers Belgium (01000). For an arrondissement use dataset_id national:NodeID674."};
    const meta=d.areas[area];
    // The path is derived only after membership in the fixed manifest is established.
    const shard=await assets.json(ROOT+area+".json"),series=shard?.counts?.[args.scope];
    const expected=(m.last_year-m.first_year+1)*m.periods.length;
    if(shard?.version!==m.version||shard?.dataset_id!==args.dataset_id||shard?.area!==area||
      !Array.isArray(series?.xlsx)||series.xlsx.length!==expected||!series.zip_overrides)
      return{error:"The reviewed snapshot shard is missing or inconsistent; no values returned."};
    const rows=[],missing=[],missingXlsx=[],missingZip=[];
    for(let year=first;year<=last;year++){
      const i=(year-m.first_year)*m.periods.length+m.periods.indexOf(period);
      const x=series.xlsx[i],z=Object.hasOwn(series.zip_overrides,String(i))?series.zip_overrides[i]:x;
      if([x,z].some(v=>v!==null&&(!Number.isSafeInteger(v)||v<0)))return{error:"Invalid count in the reviewed snapshot; no values returned."};
      if(x===null)missingXlsx.push(year);if(z===null)missingZip.push(year);
      if(args.edition==="compare"){
        if(x===null&&z===null){missing.push(year);continue}
        rows.push({year,period,xlsx:x,zip:z,difference_zip_minus_xlsx:x!==null&&z!==null?z-x:null,
          status:x===null?"zip_only":z===null?"xlsx_only":x===z?"equal":"different"});
      }else{
        const v=args.edition==="xlsx"?x:z;
        if(v===null){missing.push(year);continue}
        rows.push({year,period,transactions:v});
      }
    }
    const sourceFormats=args.edition==="compare"?["xlsx","zip"]:[args.edition];
    const sourceData=Object.fromEntries(sourceFormats.map(f=>[f,d.sources[f]]));
    const differences=rows.filter(r=>r.status==="different").length;
    const periodContext=[];
    for(const year of missing){
      const available={};
      for(const f of sourceFormats){
        available[f]=[];
        for(let j=0;j<m.periods.length;j++){
          const i=(year-m.first_year)*m.periods.length+j,x=series.xlsx[i];
          const v=f==="zip"&&Object.hasOwn(series.zip_overrides,String(i))?series.zip_overrides[i]:x;
          if(Number.isSafeInteger(v)&&v>=0)available[f].push(m.periods[j]);
        }
      }
      if(Object.values(available).some(p=>p.length))periodContext.push({year,available_periods:available});
    }
    // the figures themselves: every year for a short selection, otherwise the ends and the extremes
    const say=r=>r.year+": "+(args.edition==="compare"?"xlsx "+(r.xlsx?.toLocaleString("en-US")??"none")+", zip "+(r.zip?.toLocaleString("en-US")??"none"):r.transactions.toLocaleString("en-US")),val=r=>r.transactions,figures=[];
    if(rows.length>1)figures.push("Transactions, "+args.scope.replace("_"," ")+", "+(period==="Y"?"whole year":period)+": "+(rows.length<=6?rows.map(say).join("; "):say(rows[0])+"; "+say(rows.at(-1))+(args.edition==="compare"?"":"; highest "+say(rows.reduce((a,b)=>val(b)>val(a)?b:a))+", lowest "+say(rows.reduce((a,b)=>val(b)<val(a)?b:a))))+".");
    return {key_facts:[rows.length+" observation(s) returned from the reviewed "+args.edition+" edition selection for "+meta.name_nl+".",...figures,
      ...(rows.length===1&&args.edition!=="compare"?[rows[0].year+" "+period+": "+rows[0].transactions+" transactions."]:[]),
      ...(args.edition==="compare"?[differences+" matched-period count(s) differ; unavailable observations are null, not zero."]:[]),
      ...(missing.length?[missing.length+" requested year(s) have no observation for the selected period and edition selection."]:[]),
      ...periodContext.slice(0,3).map(c=>c.year+" (selected area/category): "+Object.entries(c.available_periods).map(([f,p])=>f.toUpperCase()+" has "+(p.length?p.join(", ")+" only":"no observed periods")).join("; ")+". Not evidence for an annual total."),
      "Snapshot inspected "+m.inspected_on+"; not a current publisher-file query."],
      dataset_id:args.dataset_id,edition:args.edition,scope:args.scope,source_category_nl:m.scopes[args.scope],area,area_name_nl:meta.name_nl,area_name_fr:meta.name_fr,
      period,year_from:first,year_to:last,measure:m.measure,unit:m.unit,rows,missing_years:missing,...(periodContext.length?{missing_period_context:periodContext}:{}),
      ...(args.edition==="compare"?{missing_xlsx_years:missingXlsx,missing_zip_years:missingZip,comparison:{different: differences,equal:rows.filter(r=>r.status==="equal").length,xlsx_only:rows.filter(r=>r.status==="xlsx_only").length,zip_only:rows.filter(r=>r.status==="zip_only").length}}:{}),
      provenance:{source:"Statbel, reviewed official structured distribution(s)",publisher:"Statbel",processed_by:"Belgium Data Desk",processing:"Transaction counts normalized from official distributions",licence:m.licence,
        version:m.version,inspected_on:m.inspected_on,review_run:m.review_run,distributions:sourceData,shard_sha256:meta.sha256},
      note:"Counts are as supplied in the selected edition; no automatic choice of authoritative edition or reconciliation to PDF-derived historical data. Do not sum annual, half-year and quarterly values together."};
  },
  examples:[
    {args:{dataset_id:"national:NodeID671",edition:"xlsx",scope:"houses",year_from:1973,year_to:1973,period:"Y"},note:"Official annual national house transactions in 1973.",replay:true},
    {args:{dataset_id:"national:NodeID674",edition:"compare",scope:"apartments",area:"23000",year_from:2005,year_to:2005,period:"Y"},note:"Compare the two editions of Halle-Vilvoorde apartment counts."},
    {args:{dataset_id:"national:NodeID674",edition:"compare",scope:"houses",area:"44000",year_from:2018,year_to:2018,period:"Q1"},note:"Is there a 2018 first-quarter observation in each edition?"}
  ]
});

export default tool;
