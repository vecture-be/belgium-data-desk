// Response detail release candidate. Opt-in at environment level until the
// frozen production MCP schema and marketplace listing have been reviewed.
// Do not truncate arbitrary JSON: preserve domain-specific facts, warnings,
// completeness, provenance, source URLs and anomalous audit records.
const DETAIL_TOOLS=new Set(["electricity_grid","get_dataset","train_punctuality","search_datasets","catalogue_overview","preview_dataset"]);
export const DETAIL_ENABLED=env=>env?.MCP_RESPONSE_DETAIL_PREVIEW==="1";
export const supportsDetail=name=>DETAIL_TOOLS.has(name);
const descriptions={
  weather:"KMI/IRM observations, recent weather and 48-hour ALARO forecast for a Belgian place, with official regional warnings. Station readings may be distant; forecast is deterministic. No radar or climate normals. Example: {\"address\":\"Grote Markt 1, 3000 Leuven\"}.",
  train_punctuality:"Infrabel official punctuality: station or address, direct journeys between stations yesterday, one train's stops, IC line or national monthly figures. Cancellations are counted nationally only; no live departures. Example: {\"station\":\"Leuven\"}.",
  electricity_grid:"Elia Belgian electricity load, solar/wind, imports, imbalance prices, generation mix and CO2; current, historical or forecast Brussels days. MW quarter-hour averages, GWh energy. Forecast horizons vary by series. No retail tariffs or day-ahead price. Example: {\"date\":\"yesterday\"}.",
  get_dataset:"Get a Belgian open-data record by id: publisher, licence, dates, contact, links, schema, file evidence and quality caveats. Use preview_dataset for sample rows and full detail for complete recorded profile/SQL guidance.",
  search:"Deep-research search/fetch compatibility interface. For richer discovery, use search_datasets.",
  fetch:"Deep-research search/fetch compatibility interface. For richer metadata and quality evidence, use get_dataset."
};
export function detailDeclaration(tool){
  const desc=descriptions[tool.name]||tool.description;
  if(!supportsDetail(tool.name))return desc===tool.description?tool:{...tool,description:desc};
  return {...tool,description:desc+" Summary is default; detail=full restores the complete response.",inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema.properties,detail:{type:"string",enum:["summary","full"],default:"summary",description:"Summary preserves facts and limitations; full includes all recorded audit and detail fields."}}}};
}
const object=v=>v&&typeof v==="object"&&!Array.isArray(v);
const knownTrustFooter="Evidence, not correctness: tier 'ready' means a file link answered with the declared format when checked (see link_check); topic is auto-assigned; SQL analysis runs in the visitor's browser, not here. Relay paths serve CSV/TSV up to 8 MiB.";
export function projectDetail(name,out,detail="summary"){
  if(detail==="full"||!supportsDetail(name)||!object(out)||out.error)return out;
  // Copy on write only; the full domain answer remains available to other callers.
  const next={...out},omitted=[];
  const drop=(o,key,path=key)=>{if(Object.hasOwn(o,key)){delete o[key];omitted.push(path)}};
  const compactCoverage=(o,key,path,isComplete)=>{
    if(!Array.isArray(o[key]))return;
    const rows=o[key],retained=rows.filter(x=>!isComplete(x));
    if(retained.length===rows.length)return;
    o[key]=retained;omitted.push(path+" (complete rows)");
    o[key+"_summary"]={reported_rows:rows.length,retained_rows:retained.length,complete_rows_omitted:rows.length-retained.length};
  };
  if(name==="electricity_grid"){
    // Known complete rows are redundant; keep every incomplete or unknown row.
    for(const k of ["generation_mix","yesterday_generation_mix"]){
      if(!object(next[k]))continue;
      const g=next[k]={...next[k]};
      const componentComplete=x=>x?.complete===true&&x.expected_for_era===true&&x.quarter_hours===x.expected_quarter_hours&&x.missing_row_quarter_hours===0&&x.null_or_non_numeric_quarter_hours===0&&x.conflicting_quarter_hours===0;
      compactCoverage(g,"component_coverage",k+".component_coverage",componentComplete);
      compactCoverage(g,"fuel_coverage",k+".fuel_coverage",x=>x?.complete===true&&x.expected_for_era===true&&x.quarter_hours===x.expected_quarter_hours);
    }
    if(object(next.wind_component_coverage)){
      const w=next.wind_component_coverage={...next.wind_component_coverage};
      compactCoverage(w,"components","wind_component_coverage.components",x=>Number.isInteger(w.expected_quarter_hours)&&x?.measured_quarter_hours===w.expected_quarter_hours&&x.forecast_quarter_hours===w.expected_quarter_hours);
    }
    // Remove only audit objects that consist of recognized counts and zero
    // anomaly counters. Unknown/new fields are retained by default.
    const healthyAudit=x=>object(x)&&Object.keys(x).length>0&&Object.entries(x).every(([k,v])=>{
      if(["source_rows","distinct_quarter_hours"].includes(k))return Number.isInteger(v)&&v>=0;
      if(["duplicate_rows","invalid_or_outside_window_rows","conflicting_price_quarter_hours","conflicting_quality_quarter_hours","conflicting_system_imbalance_quarter_hours"].includes(k))return v===0;
      return k==="conflicting_quarter_hours_by_field"&&object(v)&&Object.values(v).every(n=>n===0);
    });
    if(object(next.power_observation_integrity)&&Object.values(next.power_observation_integrity).every(healthyAudit))drop(next,"power_observation_integrity");
    if(healthyAudit(next.imbalance_observation_integrity))drop(next,"imbalance_observation_integrity");
    if(object(next.imbalance)&&healthyAudit(next.imbalance.observation_integrity)){
      next.imbalance={...next.imbalance};drop(next.imbalance,"observation_integrity","imbalance.observation_integrity");
    }
  }
  if(name==="get_dataset"){
    if(object(next.analysis)){
      next.analysis={...next.analysis};
      for(const k of ["duckdb","web_sql"])drop(next.analysis,k,"analysis."+k);
    }
    if(object(next.card)&&Array.isArray(next.card.columns)){
      const c=next.card={...next.card};
      // Keep field names, types, unit evidence, missing codes and other quality
      // flags. Only repeated descriptive statistics move to full.
      c.columns=c.columns.map(col=>{if(!object(col))return col;const v={...col};for(const k of ["distinct","top","min","max"])delete v[k];return v});
      omitted.push("card.columns descriptive statistics (distinct/top/min/max)");
    }
  }
  if(name==="train_punctuality"&&next.rolling_12_months?.complete===true&&next.rolling_12_months?.latest_month_reconciles===true&&Array.isArray(next.last_13_months)&&next.last_13_months.every(x=>x&&Number.isFinite(x.on_time_pct))){
    // Full mode is needed for a historical trend table. Keep the aggregate.
    drop(next,"last_13_months");
  }
  if(name==="train_punctuality")for(const k of ["outbound","return"])if(object(next[k])&&object(next[k].all_trains)){
    // Counts, delays, peaks and the first trains stay; the table of every train is one request away.
    next[k]={...next[k]};drop(next[k],"all_trains",k+".all_trains");
  }
  if(next.note===knownTrustFooter)drop(next,"note");
  return {...next,detail:"summary",...(omitted.length?{detail_omitted:omitted,detail_note:"Request detail=full for omitted evidence. No omitted record is treated as zero or missing upstream."}:{})};
}
export const DETAIL_INSTRUCTIONS=" Selected tools accept detail=summary (default) or full. Summary omits only named detail blocks; use full for audit work. Catalogue evidence is not correctness: 'ready' is a dated link/format check; topic is auto-assigned; SQL runs in the browser, and CSV/TSV relay is limited to 8 MiB.";
