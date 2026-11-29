import {defineTool} from "../lib/tool-contract.mjs";
import {queryHistorical} from "../public/historical-data/query-v1.mjs";
export default defineTool({
  name:"historical_statistics",
  title:"Historical Belgian statistics — source-checked preview",
  description:"Queries selected aggregate values digitized by Belgium Data Desk from historical Statbel PDFs: inland freight (selected years 1965–2006) and national television registrations (1973–1986). This is a limited, AI-assisted source-checked preview, not an official Statbel distribution or a complete archive. No estimates or missing-year interpolation. Returns exact source edition, PDF page, units, licence and methodological caveats.",
  inputSchema:{type:"object",properties:{
    dataset:{type:"string",enum:["inland_navigation","television_registrations"],description:"Choose one of the currently available historical series."},
    year_from:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive earliest observation year."},
    year_to:{type:"integer",minimum:1800,maximum:2026,description:"Inclusive latest observation year."},
    scope:{type:"string",enum:["total","domestic","belgium"],description:"Total or domestic freight; Belgium for television."},
    metric:{type:"string",enum:["goods_1000_t","goods_1000_tkm","registered_holders"],description:"Freight weight, freight tonne-kilometres, or television registrations."}
  },required:["dataset"],additionalProperties:false},
  source:{publisher:"Statbel; digitized by Vecture BV",licence:"CC BY 4.0",url:"https://statbel.fgov.be/en/open-data/dcat-catalogue-statbels-archive-publications"},
  hosts:[],maxRequests:0,
  async run(client,args,ctx){
    const data=await ctx.assets.json("/historical-data/observations-v1.json");
    if(!data)return {error:"The historical preview data are not available."};
    const out=queryHistorical(data,args);
    if(out.error)return out;
    return {key_facts:[out.rows.length+" published observation(s) match the request in the source-checked historical preview.",
      ...(out.rows.length===1?[out.rows[0].year+": "+out.rows[0].value+" "+out.rows[0].unit+" ("+out.rows[0].scope+")."]:[]),
      "Selected values digitized by Vecture BV, not an official Statbel distribution; methodological breaks apply."],
      ...out,provenance:{source:out.attribution,licence:out.licence,source_pages:out.sources,version:out.version}};
  },
  examples:[
    {args:{dataset:"inland_navigation",year_from:2006,year_to:2006,scope:"total",metric:"goods_1000_t"},note:"What was total inland freight in 2006?",replay:true},
    {args:{dataset:"television_registrations",year_from:1977,year_to:1986},note:"Historical television licence totals from 1977 to 1986."}
  ]
});
