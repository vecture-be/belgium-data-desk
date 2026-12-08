// Shared query semantics for the public page and MCP. No network or SQL execution.
// Large datasets live in their own file; callers load and merge them on demand.
export const EXTRA_FILES={property_sales_regional:"observations-regional-v1.json"};

const METADATA_FIELDS=["version","status","review_note","rights_note","attribution","licence","licence_evidence"];
function metadataOf(data){
  return Object.fromEntries(METADATA_FIELDS.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
}
function metadataByDataset(data){
  return Object.fromEntries(Object.keys(data.datasets).map(id=>[id,data.dataset_metadata?.[id]||metadataOf(data)]));
}
export function mergeData(main, extra) {
  // Source identifiers are shared by rows; silently overwriting one with a
  // different source would corrupt provenance, even if the value is correct.
  for(const id of Object.keys(extra.sources)){
    if(Object.hasOwn(main.sources,id)&&JSON.stringify(main.sources[id])!==JSON.stringify(extra.sources[id]))
      throw new Error("Conflicting historical source identifier: "+id);
  }
  for(const id of Object.keys(extra.datasets)){
    if(Object.hasOwn(main.datasets,id))throw new Error("Duplicate historical dataset: "+id);
  }
  return {...main, datasets:{...main.datasets,...extra.datasets}, sources:{...main.sources,...extra.sources},
    rows:[...main.rows,...extra.rows],
    dataset_metadata:{...metadataByDataset(main),...metadataByDataset(extra)},
    extra_versions:{...(main.extra_versions||{}),...Object.fromEntries(Object.keys(extra.datasets).map(id=>[id,extra.dataset_metadata?.[id]?.version||extra.version]))}};
}

// Property categories share metric keys but not land-use semantics.
function observationUnit(d,r){
  if(r.dataset==="property_sales"||r.dataset==="property_sales_regional"){
    const land={building_land:"building land",industrial_land:"industrial land",farmland:"farmland",pasture:"pasture"}[r.scope];
    if(r.metric==="sales")return "count of properties sold";
    if(land){
      if(r.metric==="area_are")return "are (100 m²) of "+land+" sold";
      if(r.metric==="average_price_bef_per_m2")return "Belgian francs per m² of "+land;
      if(r.metric==="average_price_eur_per_m2")return "euro per m² of "+land;
    }
  }
  return d.metrics[r.metric];
}

// Coverage describes this reviewed preview, never the full Statbel archive.
function historicalCoverage(data,args,rows) {
  const {dataset,scope,metric,area}=args;
  const archive=data.rows.filter(r=>r.dataset===dataset);
  const years=archive.map(r=>r.year);
  const archiveFrom=Math.min(...years), archiveTo=Math.max(...years);
  const from=args.year_from??Math.min(archiveFrom,args.year_to??archiveFrom);
  const to=args.year_to??Math.max(archiveTo,args.year_from??archiveTo);
  const selected=archive.filter(r=>(scope===undefined||r.scope===scope)&&(metric===undefined||r.metric===metric)&&(area===undefined||r.area===area));
  const groups=new Map();
  for(const r of selected){
    const key=JSON.stringify([r.scope,r.metric]);
    if(!groups.has(key))groups.set(key,{scope:r.scope,metric:r.metric,years:new Set()});
    groups.get(key).years.add(r.year);
  }
  if(!groups.size&&scope!==undefined&&metric!==undefined)
    groups.set(JSON.stringify([scope,metric]),{scope,metric,years:new Set()});
  const property=dataset==="property_sales"||dataset==="property_sales_regional";
  function reason(year,g){
    if(property&&((g.metric.includes("_bef")&&year>=1999)||(g.metric.includes("_eur")&&year<=1998)))
      return "currency_not_applicable";
    if(dataset==="television_registrations"&&year===1987)
      return "withheld_source_disagreement";
    if(dataset==="property_sales"&&((g.scope==="houses"&&[1989,1992].includes(year))||(g.scope==="building_land"&&year===1986)))
      return "withheld_source_disagreement";
    if(year<archiveFrom||year>archiveTo)return "outside_preview";
    return g.years.size?"no_verified_observation":"series_not_established";
  }
  // Compact contiguous ranges rather than repeating hundreds of missing years.
  function ranges(g){
    const out=[];
    for(let y=from;y<=to;y++){
      if(g.years.has(y))continue;
      const status=reason(y,g), last=out.at(-1);
      if(last&&last.status===status&&last.year_to===y-1)last.year_to=y;
      else out.push({year_from:y,year_to:y,status});
    }
    return out;
  }
  const available=[...new Set(rows.map(r=>r.year))].sort((a,b)=>a-b);
  const present=new Set(available);
  const missing=[];
  for(let y=from;y<=to;y++)if(!present.has(y))missing.push(y);
  const series=[...groups.values()].sort((a,b)=>a.scope.localeCompare(b.scope)||a.metric.localeCompare(b.metric)).map(g=>({
    scope:g.scope,metric:g.metric,available_years:[...g.years].filter(y=>y>=from&&y<=to).sort((a,b)=>a-b),missing_ranges:ranges(g)
  }));
  return {year_from:from,year_to:to,archive_year_from:archiveFrom,archive_year_to:archiveTo,
    ...(area!==undefined?{area}:{}),available_years:available,missing_years:missing,
    series,year_presence_complete:missing.length===0,
    note:"Presence means at least one verified observation for the selected filters, not complete coverage across scopes, metrics or areas. Missing observations are not zero. Currency-not-applicable means the published series uses the other currency. For an unspecified regional area, series presence is the union across areas, not coverage of each area."};
}

export function queryHistorical(data, args={}) {
  const {dataset,year_from=1800,year_to=2026,scope,metric,area}=args;
  if (!Object.hasOwn(data.datasets,dataset||"")) return {error:"Choose one of: "+[...new Set([...Object.keys(data.datasets),...Object.keys(EXTRA_FILES)])].join(", ")+"."};
  const d=data.datasets[dataset];
  if (!Number.isInteger(year_from)||!Number.isInteger(year_to)||year_from<1800||year_to>2026||year_from>year_to)
    return {error:"Choose a valid inclusive year range."};
  if (scope!==undefined&&!d.scopes.includes(scope))return {error:"Scope not available for this dataset."};
  if (metric!==undefined&&!Object.hasOwn(d.metrics,metric))return {error:"Metric not available for this dataset."};
  if (area!==undefined&&!(d.areas&&Object.hasOwn(d.areas,area)))
    return {error:d.areas?"Unknown area. Use a NIS code: "+Object.entries(d.areas).slice(0,6).map(([k,v])=>k+" "+v.name_nl).join(", ")+", …":"This dataset has no areas."};
  const rows=data.rows.filter(r=>r.dataset===dataset&&r.year>=year_from&&r.year<=year_to&&
    (scope===undefined||r.scope===scope)&&(metric===undefined||r.metric===metric)&&(area===undefined||r.area===area))
    .map(r=>({...r,unit:observationUnit(d,r),...(r.area?{area_name:d.areas[r.area].name_nl}:{})}));
  const sources=Object.fromEntries([...new Set(rows.map(r=>r.source))].map(id=>[id,data.sources[id]]));
  const meta=data.dataset_metadata?.[dataset]||metadataOf(data);
  return {dataset,title:d.title,...meta,rows,sources,notes:d.notes,coverage:historicalCoverage(data,args,rows)};
}

function extraction(r) {
  if (r.method!=="automatic") return "transcribed and checked";
  if (r.agreeing_pdfs) return "automatic consensus of "+r.agreeing_pdfs+" PDFs";
  return "automatic, sum identities "+(r.check==="agreed"?"passed in NL and FR editions":"passed");
}

export function asCsv(result) {
  const quote=v=>'"'+String(v??"").replaceAll('"','""')+'"';
  const header=["dataset","year","scope","area","area_name","metric","value","unit","source_edition","pdf_page","source_url","source_sha256","corroborating_editions","extraction","licence","attribution","status"];
  return [header,...result.rows.map(r=>{const s=result.sources[r.source];return [r.dataset,r.year,r.scope,r.area,r.area_name,r.metric,r.value,r.unit,s.edition,s.page,s.url,s.sha256,(r.corroborated_by||[]).join(" "),extraction(r),result.licence,result.attribution,result.status]})]
    .map(row=>row.map(quote).join(",")).join("\r\n")+"\r\n";
}
