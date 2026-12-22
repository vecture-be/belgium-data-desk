import {defineTool} from "../lib/tool-contract.mjs";
import structuredTool from "./query-structured-dataset.mjs";
import {regionalCountEvidence} from "../lib/regional-count-evidence.mjs";
import {queryHistorical,mergeData,EXTRA_FILES} from "../public/historical-data/query-v1.mjs";
export default defineTool({
  name:"historical_statistics",
  title:"Historical Belgian statistics — source-checked preview",
  description:"Queries selected aggregate values digitized by Belgium Data Desk from historical Statbel PDFs: inland freight (selected years 1965–2006), national television registrations (1973–1986), and national property sales — number sold, proceeds and average price of houses, villas, apartments, building land, commercial and industrial buildings, industrial land, farmland and pasture (1975–2004; Belgian francs to 1998, euro from 1999; the last five groups extracted automatically and confirmed by at least two independent PDFs), and property_sales_regional: sales and proceeds of houses, villas, apartments and building land by region, province and arrondissement (NIS code in area) for the years whose tables passed administrative sum checks and the national anchor. This is a limited, AI-assisted source-checked preview, not an official Statbel distribution or a complete archive. No estimates or missing-year interpolation. Returns exact source edition, PDF page, units, licence and methodological caveats.",
  inputSchema:{type:"object",properties:{
    dataset:{type:"string",enum:["inland_navigation","television_registrations","property_sales","property_sales_regional"],description:"Choose one of the currently available historical series."},
    year_from:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive earliest observation year."},
    year_to:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive latest observation year."},
    scope:{type:"string",enum:["total","domestic","belgium","houses","villas","apartments","building_land","commercial_buildings","industrial_buildings","industrial_land","farmland","pasture"],description:"Total or domestic freight; belgium for television; for property sales: houses, villas, apartments, building_land, commercial_buildings, industrial_buildings, industrial_land, farmland or pasture."},
    area:{type:"string",pattern:"^[0-9]{5}$",description:"property_sales_regional only: NIS code of a region (02000 Flanders, 03000 Wallonia, 04000 Brussels), province (e.g. 10000 Antwerpen, 20001 Vlaams-Brabant) or arrondissement (e.g. 11000 Antwerpen, 44000 Gent, 62000 Luik)."},
    metric:{type:"string",enum:["goods_1000_t","goods_1000_tkm","registered_holders","sales","area_are","proceeds_1000_bef","average_price_1000_bef","average_price_bef_per_m2","proceeds_eur","average_price_eur","average_price_eur_per_m2"],description:"Freight weight or tonne-kilometres; television registrations; for property sales: sales (count), area_are (land area sold, in are: 100 m² each), proceeds and average price in BEF (to 1998) or EUR (from 1999)."}
  },required:["dataset"],additionalProperties:false},
  source:{publisher:"Statbel",licence:"CC BY 4.0",url:"https://statbel.fgov.be/en/open-data/dcat-catalogue-statbels-archive-publications"},
  hosts:[],maxRequests:0,
  async run(client,args,ctx){
    let data=await ctx.assets.json("/historical-data/observations-v1.json");
    if(!data)return {error:"The historical preview data are not available."};
    if(Object.hasOwn(EXTRA_FILES,args.dataset||"")){
      const extra=await ctx.assets.json("/historical-data/"+EXTRA_FILES[args.dataset]);
      if(!extra)return {error:"The regional historical data are not available."};
      data=mergeData(data,extra);
    }
    const out=queryHistorical(data,args);
    if(out.error)return out;
    // Compare only like-for-like annual transaction counts. Keep PDF editions
    // and later structured editions separate, including independently available years.
    if(["property_sales","property_sales_regional"].includes(args.dataset)&&args.metric==="sales"&&["houses","apartments","building_land"].includes(args.scope)){
      const national=args.dataset==="property_sales",area=national?"01000":args.area;
      const from=Math.max(1973,out.coverage.year_from),to=Math.min(2018,out.coverage.year_to);
      if(area&&from<=to){
        const official=await structuredTool.run(null,{dataset_id:national?"national:NodeID671":"national:NodeID674",edition:"compare",scope:args.scope,area,year_from:from,year_to:to,period:"Y"},ctx);
        if(!official.error){
          const pdf=new Map(out.rows.map(r=>[r.year,r]));
          const comparisons=official.rows.map(r=>{const p=pdf.get(r.year);return {year:r.year,pdf:p?.value??null,xlsx:r.xlsx,zip:r.zip,status:!p?"structured_only":p.value===r.xlsx&&p.value===r.zip?"equal":"vintage_difference",...(p&&r.xlsx!==null?{difference_xlsx_minus_pdf:r.xlsx-p.value}:{})};});
          const byYear=new Map(comparisons.map(r=>[r.year,r]));
          out.rows=out.rows.map(r=>({...r,reconciliation:byYear.get(r.year)||{status:"no_matching_structured_observation"}}));
          out.reconciliation={structured_dataset_id:official.dataset_id,structured_version:official.provenance.version,structured_provenance:official.provenance,structured_only:comparisons.filter(r=>r.status==="structured_only"),matched:comparisons.filter(r=>r.status==="equal").length,different:comparisons.filter(r=>r.status==="vintage_difference").length,note:"Differences may reflect publication vintages or definitions; structured-only values do not verify unreleased OCR. Neither edition is silently substituted."};
          if(!national){
            const recovered=await regionalCountEvidence(ctx.assets,{area,scope:args.scope,yearFrom:from,yearTo:to,structuredVersion:official.provenance.version,structuredRows:official.rows,publishedRows:out.rows});
            if(recovered)out.reconciliation.recovered_pdf_count_evidence=recovered;
          }
        }else{
          out.reconciliation={status:"structured_comparison_unavailable",reason:official.error,note:"The official structured comparator covers Belgium and arrondissements, not regional or provincial aggregates."};
        }
      }
    }
    // first, last and extremes of each published series: what most questions about a historical series ask
    const series=new Map();for(const r of out.rows){const k=[r.metric,r.scope,r.area_name||""].join("|");(series.get(k)||series.set(k,[]).get(k)).push(r)}
    const says=v=>Number(v).toLocaleString("en-US",{maximumFractionDigits:2}),summary=[];
    for(const rows of series.values()){
      if(rows.length<2||summary.length>=5)continue;
      const s=[...rows].sort((a,b)=>a.year-b.year),a=s[0],z=s.at(-1),top=s.reduce((m,r)=>r.value>m.value?r:m),low=s.reduce((m,r)=>r.value<m.value?r:m);
      summary.push([String(a.scope||"").replace(/_/g," "),a.metric&&a.metric.replace(/_/g," "),a.area_name].filter(Boolean).join(", ")+": "+says(a.value)+" in "+a.year+", "+says(z.value)+" in "+z.year+" ("+a.unit+
        "); highest "+says(top.value)+" in "+top.year+", lowest "+says(low.value)+" in "+low.year+", over "+s.length+" published years.");
    }
    return {key_facts:[...summary,out.rows.length+" published observation(s) match the request in the source-checked historical preview.",
      ...(out.rows.length===1?[out.rows[0].year+": "+out.rows[0].value+" "+out.rows[0].unit+" ("+out.rows[0].scope+(out.rows[0].area_name?", "+out.rows[0].area_name:"")+")."]:[]),
      ...(out.coverage.missing_years.length?[out.coverage.missing_years.length+" year(s) in the selected coverage interval have no matching verified observation; see coverage for reasons. Missing is not zero."]:[]),
      ...(out.reconciliation?.recovered_pdf_count_evidence?.rows?.some(r=>r.status==="match_one_pdf"||r.status==="match_both_language_editions"||r.status==="match_multiple_pdf_readings")?["Recovered withheld PDF count readings match both structured editions for "+out.reconciliation.recovered_pdf_count_evidence.rows.filter(r=>r.status==="match_one_pdf"||r.status==="match_both_language_editions"||r.status==="match_multiple_pdf_readings").length+" additional year(s); see reconciliation. These remain outside the released PDF preview."]:[]),
      "Selected historical values are source-checked digitizations, not an official Statbel distribution; methodological breaks apply."],
      ...out,provenance:{source:"Statbel historical publications",publisher:"Statbel",processed_by:"Belgium Data Desk",processing:"Source-checked digitization; not an official Statbel distribution",licence:out.licence,source_pages:out.sources,version:out.version}};
  },
  examples:[
    {args:{dataset:"inland_navigation",year_from:2006,year_to:2006,scope:"total",metric:"goods_1000_t"},note:"What was total inland freight in 2006?",replay:true},
    {args:{dataset:"television_registrations",year_from:1977,year_to:1986},note:"Historical television licence totals from 1977 to 1986."},
    {args:{dataset:"property_sales",scope:"apartments",metric:"average_price_1000_bef",year_from:1975,year_to:1998},note:"Average apartment sale price in Belgium, 1975–1998."},
    {args:{dataset:"property_sales_regional",scope:"houses",area:"44000",metric:"sales"},note:"Houses sold in the arrondissement of Gent, by year."}
  ]
});
