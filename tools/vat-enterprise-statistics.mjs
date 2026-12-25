// Reviewed official be.STAT crosstables only; no live fetch or arbitrary file access.
import {defineTool} from "../lib/tool-contract.mjs";

export const VAT_ID="curated:statbel-vat-region-sector-2025";
const ROOT="/structured-data/vat-enterprises/2025.json";
const GEOGRAPHIES=["flanders","brussels","wallonia","foreign","unknown","all_localities"];
const SECTIONS=[..."ABCDEFGHIJKLMNOPQRSTUV","UNKNOWN","ALL"];
const LABELS=["Agriculture, forestry and fishing","Mining and quarrying","Manufacturing","Electricity, gas, steam and air conditioning supply","Water supply, sewerage, waste management and remediation","Construction","Wholesale and retail trade","Transportation and storage","Accommodation and food service activities","Publishing, broadcasting and content production/distribution","Telecommunications, computer programming, consulting, computing infrastructure and other information services","Financial and insurance activities","Real estate activities","Professional, scientific and technical activities","Administrative and support service activities","Public administration, defence and compulsory social security","Education","Human health and social work","Arts, sports and recreation","Other service activities","Households as employers and own-use production","Extraterritorial organisations and bodies","Unknown economic activity","All economic activities"];
const MEASURES=["active","registrations","deregistrations"];
const VIEWS=["6eb9510f-4607-49a9-a5bf-5b9be683ed52","68a3ad62-18c5-464b-94b6-d7e6ec75cf0c","60ffbb65-18b1-4fa2-858b-1541ae6cb2a2"];
const ANCHORS=[[1202139,154548,167403,242306],[119189,15289,14028,22759],[104869,14294,17426,17573]];
// Preserve the reviewed missing-cell positions independently of numeric reconciliation.
const NULL_MASKS=["B:4|C:4|D:4|E:4|G:4|I:4|J:4|K:4|L:4|M:4|N:4|O:4|P:3|P:4|Q:4|R:4|U:4|V:4|UNKNOWN:4","B:4|C:4|D:4|E:4|G:4|I:4|J:4|K:4|L:4|M:4|N:4|O:4|P:3|P:4|Q:4|R:4|U:4|V:4|UNKNOWN:4","B:4|C:4|D:4|E:4|G:4|I:4|J:4|K:4|L:4|M:4|N:4|O:4|P:3|P:4|Q:4|R:4|U:4|V:4|UNKNOWN:4"];
const SOURCE="https://statbel.fgov.be/en/themes/enterprises/vat-registered-businesses/vat-registered-enterprises";
const MISSING="Publisher dot (.) means no numeric observation in this export; preserved as null, not zero. Reconciliation of known counts does not change those markers.";
const NOTE="Annual VAT units by head-office location, not establishments, all KBO entities or employment. The published all_localities total includes foreign and unknown head offices. NACE-BEL 2025 sections differ from NACE 2008 (including K and N); do not splice vintages. Registrations include first registrations and re-registrations, not exclusively new firms. Deregistrations are VAT events, not bankruptcies. Registration balance is registrations minus deregistrations, not a measure of stock growth in a sector or region. No municipal, legal-form, employer-class or historical breakdown is provided by this snapshot.";
const validCount=v=>Number.isSafeInteger(v)&&v>=0;
const knownSum=xs=>xs.reduce((s,v)=>s+(v===null?0:v),0);
function exactKeys(obj,keys){
  return !!obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
}
export function validateVatSnapshot(s){
  if(s?.version!=="2026-12-06.1"||s.reference_year!==2025||s.nace_vintage!==2025||s.reviewed_on!=="2026-12-06"||
    !Array.isArray(s.columns)||s.columns.join("|")!==GEOGRAPHIES.join("|")||
    !exactKeys(s.tables,MEASURES)||!exactKeys(s.sources,MEASURES)||s.anchor_url!==SOURCE)return false;
  for(const [i,m] of MEASURES.entries()){
    const t=s.tables[m],src=s.sources[m],id=VIEWS[i];
    if(src?.view_id!==id||src.pdf!=="https://bestat.statbel.fgov.be/bestat/api/views/"+id+"/result/PDF"||src.view!=="https://bestat.statbel.fgov.be/bestat/crosstable.xhtml?view="+id||!exactKeys(t,SECTIONS))return false;
    for(const k of SECTIONS){
      const row=t[k];
      if(!Array.isArray(row)||row.length!==GEOGRAPHIES.length||row.some(v=>v!==null&&!validCount(v))||!validCount(row[5])||knownSum(row.slice(0,5))!==row[5])return false;
    }
    const nullMask=SECTIONS.flatMap(k=>t[k].flatMap((v,j)=>v===null?[k+":"+j]:[])).join("|");
    if(nullMask!==NULL_MASKS[i])return false;
    for(let j=0;j<GEOGRAPHIES.length;j++){
      if(!validCount(t.ALL[j])||knownSum(SECTIONS.slice(0,-1).map(k=>t[k][j]))!==t.ALL[j])return false;
    }
    if(["ALL","F","G","N"].some((k,j)=>t[k][5]!==ANCHORS[i][j]))return false;
  }
  return true;
}
async function jsonAudit(assets,s){
  const a=await assets.json("/structured-data/vat-enterprises/2025-json-audit.json");
  if(a?.snapshot_version!==s.version||!/^\w{64}$/.test(a.snapshot_sha256||"")||!Array.isArray(a.results)||a.results.length!==3)return null;
  if(!MEASURES.every(m=>a.results.filter(x=>x.name===m&&x.source===s.sources[m].pdf.replace(/\/PDF$/,"/JSON")&&/^[a-f0-9]{64}$/.test(x.sha256)&&Number.isSafeInteger(x.bytes)&&x.bytes>0&&x.cells===144&&x.matched===144&&Array.isArray(x.mismatches)&&!x.mismatches.length&&Number.isFinite(Date.parse(x.retrieved_at))).length===1))return null;
  return {snapshot_sha256:a.snapshot_sha256,workflow_run:a.workflow_run,cell_positions_compared:432,matched:432,distributions:a.results.map(({name,source,retrieved_at,bytes,sha256,cells,matched})=>({name,source,retrieved_at,bytes,sha256,cells,matched})),note:"Independent later JSON export audit; hashes describe bytes retrieved at the stated dates, not the original PDF files or today's live views."};
}
export async function vatEvidence(assets,id){
  if(id!==VAT_ID)return null;
  const s=await assets.json(ROOT);
  if(!validateVatSnapshot(s))return null;
  const audit=await jsonAudit(assets,s);
  return {tool:"vat_enterprise_statistics",snapshot_version:s.version,inspected_on:s.reviewed_on,reference_year:s.reference_year,nace_vintage:s.nace_vintage,
    geography:GEOGRAPHIES,sections:SECTIONS,measures:MEASURES,published_cell_positions:432,numeric_cells:375,null_cells:57,
    distributions:s.sources,anchor_url:SOURCE,validation:"Published row and column totals reconcile against all numeric cells; 12 independent national press-release anchors agree. Blank cells preserved."+(audit?" Later source JSON audit: 432/432 cells agree.":" No raw publisher file hashes or independent MDB validation."),...(audit?{source_json_audit:audit}:{}),
    note:NOTE+" "+MISSING};
}
const toRow=(s,section,col)=>{
  const active=s.tables.active[section][col],registrations=s.tables.registrations[section][col],deregistrations=s.tables.deregistrations[section][col];
  return {nace_section:section,sector:LABELS[SECTIONS.indexOf(section)],active,registrations,deregistrations,
    registration_balance:registrations===null||deregistrations===null?null:registrations-deregistrations};
};
export default defineTool({
  name:"vat_enterprise_statistics",
  title:"Belgian VAT enterprise counts by NACE-BEL 2025 section and region",
  description:"Query a reviewed immutable snapshot of Statbel's annual 2025 be.STAT crosstables: active VAT-registered enterprises at year-end, registrations (first or repeat), and deregistrations. Covers NACE-BEL 2025 sections A–V plus unknown activity; head-office Flanders, Brussels-Capital, Wallonia, foreign, unknown or the published all-localities total (includes foreign and unknown). Omit nace_section for every non-overlapping section plus a separate total. Explicit source blanks are null, not zero. Returns published counts and registration balance where both events are numeric. Not municipal, employer-class, legal-form, monthly, historical or NACE 2008 statistics, not all KBO entities, local establishments, employment, survival or bankruptcy rates. No live file queries; the official latest-year views can subsequently change.",
  inputSchema:{type:"object",properties:{
    year:{type:"integer",enum:[2025],description:"Statistical reference year; this reviewed snapshot is 2025 only."},
    nace_vintage:{type:"integer",enum:[2025],description:"Classification edition NACE-BEL 2025, not the NACE 2008 edition."},
    geography:{type:"string",enum:GEOGRAPHIES,description:"Select one published head-office geography; all_localities includes foreign and unknown (default)."},
    nace_section:{type:"string",enum:SECTIONS,description:"Select one NACE-BEL 2025 section, UNKNOWN activity or ALL activities. Omit for all non-overlapping sections plus a separate published total."}
  },required:["year","nace_vintage"],additionalProperties:false},
  source:{publisher:"Statbel",licence:"Statbel open data; attribute publisher",url:SOURCE},
  hosts:[],maxRequests:0,
  async run(client,args,{assets}){
    if((args.year??2025)!==2025||(args.nace_vintage??2025)!==2025)return{error:"Only the reviewed reference year 2025 with NACE-BEL 2025 is available."};
    const geography=args.geography??"all_localities",col=GEOGRAPHIES.indexOf(geography);
    if(col<0||args.nace_section!==undefined&&!SECTIONS.includes(args.nace_section))return{error:"Select a supported head-office geography and NACE-BEL 2025 section."};
    const s=await assets.json(ROOT);
    if(!validateVatSnapshot(s))return{error:"The reviewed VAT enterprise snapshot could not be verified; no counts returned."};
    const audit=await jsonAudit(assets,s);
    const selected=args.nace_section?[args.nace_section]:SECTIONS.slice(0,-1),rows=selected.map(k=>toRow(s,k,col));
    const total=toRow(s,"ALL",col);
    const focus=args.nace_section?rows[0]:total,display=v=>v===null?"not reported":v.toLocaleString("en-US"),
      where={flanders:"head office in Flanders",brussels:"head office in the Brussels-Capital Region",wallonia:"head office in Wallonia",foreign:"head office abroad",unknown:"head office unknown",all_localities:"all of Belgium's VAT register, foreign and unknown head offices included"}[geography];
    return {key_facts:[focus.sector+", "+where+", 2025: active VAT units at year end "+display(focus.active)+"; registrations "+display(focus.registrations)+"; deregistrations "+display(focus.deregistrations)+".",
      "Source uses NACE-BEL 2025 and head-office geography. The all-localities total includes foreign and unknown locations.",
      "Reviewed immutable crosstable snapshot; not a current publisher-file query."],
      dataset_id:VAT_ID,year:s.reference_year,nace_vintage:s.nace_vintage,geography,rows,
      ...(!args.nace_section?{published_total:total}:{}),
      measure_definitions:{active:"VAT-registered units at 31 December 2025",registrations:"Annual first registrations and re-registrations",deregistrations:"Annual VAT deregistrations",registration_balance:"Registrations minus deregistrations, only when both published counts are numeric"},
      provenance:{source:"Statbel annual VAT enterprise statistics, three official be.STAT PDF crosstables",version:s.version,reviewed_on:s.reviewed_on,distributions:s.sources,independent_anchors:SOURCE,method:audit?s.method+" Later independently reconciled against all 432 cell positions in official JSON exports; see source_json_audit.":s.method,...(audit?{source_json_audit:audit}:{})},
      note:NOTE+" "+MISSING};
  },
  examples:[
    {args:{year:2025,nace_vintage:2025,geography:"flanders",nace_section:"F"},note:"Construction enterprises and annual movements in Flanders in 2025.",replay:true},
    {args:{year:2025,nace_vintage:2025,geography:"brussels"},note:"Compare published sectors headquartered in Brussels-Capital."},
    {args:{year:2025,nace_vintage:2025,nace_section:"ALL"},note:"Published all-localities total, including foreign and unknown head offices."}
  ]
});
