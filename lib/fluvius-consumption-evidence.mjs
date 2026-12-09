// Reviewed whole-file comparison summaries only: no fine-grained differencing results.
const ROOT="/relationships/fluvius-consumption-2026-12-09.json";
const IDS=new Set(["curated:fluvius-consumption-street","harvest:fluvius:1_03-verbruiksgegevens-op-straatniveau","harvest:fluvius:1_01-verbruiksgegevens-op-nace-sectorniveau000","curated:fluvius-consumption-sector-nace","harvest:fluvius:1_06a-verbruiksgegevens-per-statistische-sector-met-nace-sector-en-nace-subsecto","harvest:fluvius:1_06b-verbruiksgegevens-statistische-sector-met-nace-sector"]);
const hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const count=n=>Number.isSafeInteger(n)&&n>=0;
export async function consumptionReconciliation(reader,id,selectedUrl){
  if(!IDS.has(id)||typeof selectedUrl!=="string")return null;
  const r=await reader.json(ROOT);
  if(r?.version!==1||!hash(r.artifact_sha256)||typeof r.audit_commit!=="string"||!/^[a-f0-9]{40}$/.test(r.audit_commit)||!Array.isArray(r.datasets)||r.datasets.length!==4||!Array.isArray(r.comparisons)||r.comparisons.length!==4)return null;
  if(!r.datasets.every(d=>Array.isArray(d.ids)&&hash(d.sha256)&&hash(d.legend?.sha256)&&count(d.rows)&&count(d.groups)&&d.groups>0&&d.rows>=d.groups&&Number.isFinite(Date.parse(d.downloaded_at))&&d.distribution?.startsWith("https://opendata.fluvius.be/explore/dataset/")&&d.legend.url?.startsWith("https://opendata.fluvius.be/api/")))return null;
  const ds=new Map(r.datasets.map(d=>[d.key,d]));
  if(ds.size!==4||r.datasets.reduce((sum,d)=>sum+d.rows,0)!==r.total_source_rows)return null;
  const matches=r.datasets.filter(d=>d.ids.includes(id)&&d.distribution===selectedUrl);
  if(matches.length!==1)return null;
  for(const c of r.comparisons){
    if(c.left===c.right||!ds.has(c.left)||!ds.has(c.right)||![c.union,c.matched,c.left_only,c.right_only].every(count)||c.union!==c.matched+c.left_only+c.right_only||ds.get(c.left).groups!==c.matched+c.left_only||ds.get(c.right).groups!==c.matched+c.right_only)return null;
    for(const m of [c.offtake,c.injection,c.published_access_point_count])if(!m||![m.equal,m.different,m.incomplete].every(count)||m.equal+m.different+m.incomplete!==c.matched)return null;
    const t=c.offtake.different_with_abs_delta_at_most_1000_kwh;
    if(!count(t)||t>c.offtake.different)return null;
  }
  const {ids,...source}=matches[0];
  return {status:"dated_cross_export_reconciliation",source,comparison_grain:["consumption year","raw municipality label","raw market label","raw direction label"],comparisons:r.comparisons.filter(c=>c.left===source.key||c.right===source.key).map(c=>({...c,offtake:{...c.offtake,different_with_abs_delta_over_1000_kwh:c.offtake.different-c.offtake.different_with_abs_delta_at_most_1000_kwh}})),
    audit_run:r.audit_run,audited_on:r.audited_on,artifact_sha256:r.artifact_sha256,report_url:reader.origin+ROOT,licence_url:r.licence_url,notes:r.common_notes,conclusion:"The four exports are not interchangeable at the audited grain. Do not combine, fill suppressed cells from another export, or use these comparisons to infer household-level data. Only aggregate discrepancy counts are released here."};
}
