// Shared query semantics for the public page and MCP. No network or SQL execution.
export function queryHistorical(data, args={}) {
  const {dataset,year_from=1800,year_to=2026,scope,metric}=args;
  if (!Object.hasOwn(data.datasets,dataset||"")) return {error:"Choose one of: "+Object.keys(data.datasets).join(", ")+"."};
  const d=data.datasets[dataset];
  if (!Number.isInteger(year_from)||!Number.isInteger(year_to)||year_from<1800||year_to>2026||year_from>year_to)
    return {error:"Choose a valid inclusive year range."};
  if (scope!==undefined&&!d.scopes.includes(scope))return {error:"Scope not available for this dataset."};
  if (metric!==undefined&&!Object.hasOwn(d.metrics,metric))return {error:"Metric not available for this dataset."};
  const rows=data.rows.filter(r=>r.dataset===dataset&&r.year>=year_from&&r.year<=year_to&&
    (scope===undefined||r.scope===scope)&&(metric===undefined||r.metric===metric))
    .map(r=>({...r,unit:d.metrics[r.metric]}));
  const sources=Object.fromEntries([...new Set(rows.map(r=>r.source))].map(id=>[id,data.sources[id]]));
  return {dataset,title:d.title,version:data.version,status:data.status,rows,sources,
    notes:d.notes,review_note:data.review_note,rights_note:data.rights_note,attribution:data.attribution,licence:data.licence};
}

export function asCsv(result) {
  const quote=v=>'"'+String(v??"").replaceAll('"','""')+'"';
  const header=["dataset","year","scope","metric","value","unit","source_edition","pdf_page","source_url","source_sha256","corroborating_editions","extraction","licence","attribution","status"];
  return [header,...result.rows.map(r=>{const s=result.sources[r.source];return [r.dataset,r.year,r.scope,r.metric,r.value,r.unit,s.edition,s.page,s.url,s.sha256,(r.corroborated_by||[]).join(" "),r.method==="automatic"?"automatic consensus of "+r.agreeing_pdfs+" PDFs":"transcribed and checked",result.licence,result.attribution,result.status]})]
    .map(row=>row.map(quote).join(",")).join("\r\n")+"\r\n";
}
