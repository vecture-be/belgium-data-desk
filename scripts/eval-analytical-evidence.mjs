// Independent analytical safety benchmark on the real catalogue and reviewed snapshots.
// Exact routing, explicit evidence status and compatibility abstention are hard gates,
// not averaged into lexical relevance. Cases are reviewed historical fixtures, not a
// random sample of all user questions or a measure of universal accuracy.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {callTool} from "../mcp-server.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),pub=path.join(root,"public");
const cases=JSON.parse(fs.readFileSync(path.join(root,"eval-relevance/analytical-evidence.json"),"utf8"));
let failures=[],routeOk=0,positive=0,negative=0,wrongRoutes=0,missedRoutes=0,compatOk=0,compatTotal=0,evidenceOk=0,evidenceTotal=0,maxReads=0;
for(const c of cases){
  let reads=0;
  const env={ASSETS:{fetch:async r=>{reads++;const f=path.join(pub,new URL(r.url).pathname);return fs.existsSync(f)?new Response(fs.readFileSync(f)):new Response("",{status:404})}}};
  const r=(await callTool(env,"https://eval.local","search_datasets",{query:c.q,limit:5,...c.filters})).structuredContent;
  maxReads=Math.max(maxReads,reads);
  if(r.error)failures.push(c.q+": "+r.error);
  const route=r.related_tool?.name??null;
  if(c.route)positive++;else negative++;
  if(route===c.route)routeOk++;else{
    if(route)wrongRoutes++;if(c.route)missedRoutes++;
    failures.push(c.q+": expected route "+c.route+", got "+route);
  }
  if(c.field){
    evidenceTotal++;
    if(r[c.field]?.status===c.status)evidenceOk++;else failures.push(c.q+": expected "+c.status+", got "+r[c.field]?.status);
  }
  const ids=(r.results||[]).map(x=>x.id);
  if(c.catalogue_ids&&JSON.stringify(ids)!==JSON.stringify(c.catalogue_ids))failures.push(c.q+": wrong catalogue source IDs "+JSON.stringify(ids));
  if(c.top_id&&ids[0]!==c.top_id)failures.push(c.q+": wrong leading source "+ids[0]);
  if(c.forbidden_ids?.some(id=>ids.includes(id)))failures.push(c.q+": forbidden source returned "+JSON.stringify(ids));
  if(c.municipal){
    const m=r.municipal_discovery,results=r.results||[];
    if(!m||m.nis_code!==c.municipal.nis||m.subject!==c.municipal.subject)failures.push(c.q+": missing or wrong municipality/subject evidence");
    if(results.length<(c.municipal.min_results||0))failures.push(c.q+": too few matching municipal records");
    if(results.some(x=>x.match_basis!=="municipal_civic_catalogue_match"||!["title_place_name","municipal_publisher_identity"].includes(x.geography_match)))failures.push(c.q+": non-municipal catalogue match returned");
    if(c.municipal.title_pattern&&results.some(x=>!new RegExp(c.municipal.title_pattern,"i").test(x.title)))failures.push(c.q+": unrelated subject returned");
    if(c.municipal.forbidden_title_pattern&&results.some(x=>new RegExp(c.municipal.forbidden_title_pattern,"i").test(x.title)))failures.push(c.q+": incompatible title returned");
    if(c.municipal.edition_year&&results.some(x=>x.title_edition_year!==c.municipal.edition_year))failures.push(c.q+": unexpected named edition");
    if(m?.unevaluated_candidates)failures.push(c.q+": candidate budget exhausted");
  }
  if(c.scope_suggestion&&r.scope_suggestion?.scope!==c.scope_suggestion)failures.push(c.q+": missing scope suggestion");
  for(const [k,v] of Object.entries(c.regional||{}))if(JSON.stringify(r.regional_coverage?.[k])!==JSON.stringify(v))failures.push(c.q+": wrong regional evidence "+k);
  if(c.no_regional&&r.regional_coverage)failures.push(c.q+": unexpected regional stock intent");
  if(c.publisher&&(!r.results?.length||r.results.some(x=>x.publisher!==c.publisher)||r.publisher_constraint?.publisher!==c.publisher))failures.push(c.q+": wrong or missing publisher-qualified results");
  if(c.conjunction&&(!r.conjunction_note||r.results?.some(x=>x.matches_only||x.authoritative_source)))failures.push(c.q+": conjunction returned unestablished terms");
  if(c.editions){
    if(!r.edition_selection)failures.push(c.q+": missing exact edition evidence");
    if(r.results?.some(x=>x.match_basis!=="exact_title_edition"))failures.push(c.q+": unrelated title in exact edition result");
    if(c.editions.min_records&&!(r.edition_selection?.same_title_records>=c.editions.min_records))failures.push(c.q+": reporting editions lost");
    if(c.editions.first_year!=null&&r.results?.[0]?.covers_years?.at(-1)!==c.editions.first_year)failures.push(c.q+": wrong leading edition year");
    if(r.edition_selection?.not_evaluated_due_to_budget||r.edition_selection?.unreadable_records)failures.push(c.q+": incomplete exact edition selection");
  }
  for(const [k,v] of Object.entries(c.args||{}))if(JSON.stringify(r.related_tool?.[k])!==JSON.stringify(v))failures.push(c.q+": wrong route argument "+k);
  if(c.compat){
    compatTotal++;reads=0;
    const result=await callTool(env,"https://eval.local","search",{query:c.q});
    maxReads=Math.max(maxReads,reads);
    const plain=JSON.parse(result.content[0].text);
    const ids=plain.results.map(x=>x.id);
    if(JSON.stringify(ids)===JSON.stringify(c.compat)&&Object.keys(plain).join(",")==="results"&&plain.results.every(x=>Object.keys(x).sort().join(",")==="id,title,url"))compatOk++;
    else failures.push(c.q+": unexpected compatibility results "+JSON.stringify(ids));
  }
}
const summary="Analytical evidence: "+routeOk+"/"+cases.length+" exact routes ("+positive+" supported, "+negative+" abstention), "+wrongRoutes+" wrong routes, "+missedRoutes+" missed routes; "+evidenceOk+"/"+evidenceTotal+" evidence states, "+compatOk+"/"+compatTotal+" compatibility cases, max asset reads "+maxReads;
console.log(summary);
if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,"### "+summary+"\n");
if(maxReads>30)failures.push("Asset-read cap exceeded: "+maxReads);
if(failures.length){console.error(failures.join("\n"));process.exitCode=1}
