import {defineTool} from "../lib/tool-contract.mjs";
import structuredTool from "./query-structured-dataset.mjs";
import {regionalCountEvidence} from "../lib/regional-count-evidence.mjs";
import {HISTORICAL_TABLES} from "../lib/historical-tables-config.mjs";
import {queryTable} from "../lib/historical-tables.mjs";
import {queryHistorical,mergeData,EXTRA_FILES} from "../public/historical-data/query-v1.mjs";
export default defineTool({
  name:"historical_statistics",
  title:"Historical Belgian statistics — digitized archive tables",
  description:"Figures from Statbel's printed archive, digitized by Belgium Data Desk; most exist nowhere else as data. Population, births, deaths, moves, marriages and divorces by municipality 1966–1991. Taxable income by municipality, income years 1969–2004: average, median, total. Vehicles: on the road by municipality 1953–2005, by fuel, age and engine size; new registrations by municipality 1955–2006, make and fuel; second-hand registrations by place, make, model and fuel 1994–2006. Farming and fishing: slaughtered animals by species and province 1963–2007, milk collected 1965–2007, sea-fish landings 1962–2007. Industry: production by PRODCOM product 1994–2004, jobs, wages and orders by activity 1997–2004. Also inland freight (selected years 1965–2006), television registrations 1973–1986 and property sales, national 1975–2004 and by region, province or arrondissement (property_sales_regional). For the newer tables put what you need in select, in plain words; a word that is not understood returns the choices. Returns the figures with source PDF and page, units, missing years and notes on breaks. Only figures confirmed by printed sums or repeated printings are released; missing is not zero and nothing is estimated. Not an official Statbel distribution, and not for recent years.",
  inputSchema:{type:"object",properties:{
    dataset:{type:"string",enum:["inland_navigation","television_registrations","property_sales","property_sales_regional",...Object.keys(HISTORICAL_TABLES)],description:"The table. population_movement = population, births, deaths, moves, marriages and divorces by municipality 1966–1991; taxable_income = average, median and total taxable income and tax returns by municipality, income years 1969–2004; vehicle_stock = vehicles on the road by municipality; vehicles_by_fuel, vehicles_by_age and cars_by_engine_size are national; cars_by_first_registration has cars by age, fuel and province 1974–2005; vehicle_registrations are new vehicles; second_hand_* are used vehicles."},
    select:{type:"string",maxLength:200,description:"All tables except inland_navigation, television_registrations and property_sales*: what you need, in a few words in Dutch, French or English, e.g. 'diesel, cars', 'Volkswagen Golf, Hainaut', 'pigs, carcass weight, provinces'. Products and industrial activities: Dutch or French words, or the code. Leave a make or model out to get the most registered ones of a year."},
    year_from:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive earliest observation year."},
    year_to:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive latest observation year."},
    frequency:{type:"string",enum:["year","quarter","month"],description:"Default year. Quarters exist for slaughter; months for milk_collection, sea_fishing, industrial_production and second_hand_by_make (2005–2006)."},
    area:{type:"string",maxLength:80,description:"A municipality, 'arrondissement Gent', province, region or NIS code, e.g. 'Gent' or 44021. property_sales_regional takes only the NIS code of a region (02000 Flanders, 03000 Wallonia, 04000 Brussels), province (10000 Antwerpen, 20001 Vlaams-Brabant) or arrondissement (11000 Antwerpen, 44000 Gent, 62000 Luik)."},
    scope:{type:"string",enum:["total","domestic","belgium","houses","villas","apartments","building_land","commercial_buildings","industrial_buildings","industrial_land","farmland","pasture"],description:"Only for the first four datasets. Total or domestic freight; belgium for television; for property sales: houses, villas, apartments, building_land, commercial_buildings, industrial_buildings, industrial_land, farmland or pasture."},
    metric:{type:"string",enum:["goods_1000_t","goods_1000_tkm","registered_holders","sales","area_are","proceeds_1000_bef","average_price_1000_bef","average_price_bef_per_m2","proceeds_eur","average_price_eur","average_price_eur_per_m2"],description:"Only for the first four datasets. Freight weight or tonne-kilometres; television registrations; for property sales: sales (count), area_are (land area sold, in are: 100 m² each), proceeds and average price in BEF (to 1998) or EUR (from 1999)."}
  },required:["dataset"],additionalProperties:false},
  source:{publisher:"Statbel",licence:"CC BY 4.0",url:"https://statbel.fgov.be/en/open-data/dcat-catalogue-statbels-archive-publications"},
  hosts:[],maxRequests:0,
  async run(client,args,ctx){
    if(Object.hasOwn(HISTORICAL_TABLES,args.dataset||""))return queryTable(ctx.assets,args);
    const all=["inland_navigation","television_registrations","property_sales","property_sales_regional",...Object.keys(HISTORICAL_TABLES)];
    if(!all.includes(args.dataset))return {error:(args.dataset===undefined?"Give dataset":"Unknown dataset '"+String(args.dataset).slice(0,60)+"'")+". Choose one of: "+all.join(", ")+"."};
    if(args.select!==undefined||args.frequency!==undefined)return {error:"select and frequency are for the other tables; "+args.dataset+" uses scope and metric."};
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
    {args:{dataset:"vehicle_stock",select:"cars",area:"Gent",year_from:1985,year_to:1985},note:"How many cars were there in Gent in 1985?"},
    {args:{dataset:"vehicles_by_fuel",select:"diesel, petrol, cars"},note:"How did diesel overtake petrol, 1974–2005?"},
    {args:{dataset:"property_sales",scope:"apartments",metric:"average_price_1000_bef",year_from:1975,year_to:1998},note:"Average apartment sale price in Belgium, 1975–1998."},
    {args:{dataset:"second_hand_car_models",select:"Hainaut",year_from:2002,year_to:2002},note:"Most registered second-hand car models in Hainaut, 2002."},
    {args:{dataset:"property_sales_regional",scope:"houses",area:"44000",metric:"sales"},note:"Houses sold in the arrondissement of Gent, by year."}
  ]
});
