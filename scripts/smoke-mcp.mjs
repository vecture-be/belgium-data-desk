// Calls every MCP tool once against a deployed server the way an MCP client does (initialize, tools/list, tools/call).
//   node scripts/smoke-mcp.mjs [origin]     exit code 1 when a call fails or returns an error result
// Live tools reach DOV, Statbel tables, IRCEL and VMM, so a failure can also mean an upstream service is down; the output says which.
import { callThroughRollout, callPreviewWithFallback, callExpectedDeployment } from "./smoke-retry.mjs";
import {createHmac} from "node:crypto";
import fs from "node:fs";
// The latest bankruptcy month as be.STAT publishes it; updated with each reviewed release, so no figure is typed in here.
const BANKRUPTCY=(a=>{const i=a.months.length-1;return{month:a.months[i],count:Object.values(a.regions).reduce((t,r)=>t+r[i],0),jobs:a.national_job_losses.values[i]}})(JSON.parse(fs.readFileSync(new URL("../research/bankruptcy/official-regional-anchors-v1.json",import.meta.url),"utf8")));
const origin=(process.argv[2]||"https://data.vecture.be").replace(/\/$/,"");
const PROTOCOL="2025-06-18";
// Optional authenticated self-test marker; never print its value.
const TEST_TOKEN=process.env.BDD_TEST_TOKEN||"";
if(TEST_TOKEN&&TEST_TOKEN.length<24)throw new Error("BDD_TEST_TOKEN must have at least 24 characters");
let id=0,failed=0,warned=0;
const EXPECTED=process.env.BDD_EXPECTED_DEPLOYMENT||"";
async function rawRpc(method,params){
  const t=Date.now(),body=JSON.stringify({jsonrpc:"2.0",id:++id,method,params});
  const timestamp=String(Math.floor(t/1000));
  const proof=TEST_TOKEN?{"x-bdd-test-timestamp":timestamp,
    "x-bdd-test-signature":createHmac("sha256",TEST_TOKEN).update(timestamp+"\n"+body).digest("hex")}:{};
  const r=await fetch(origin+"/mcp",{method:"POST",headers:{"content-type":"application/json",
    accept:"application/json, text/event-stream","mcp-protocol-version":PROTOCOL,...proof},body});
  const text=await r.text();let responseBody=null;try{responseBody=JSON.parse(text)}catch{}
  return{status:r.status,body:responseBody,ms:Date.now()-t,text,revision:r.headers.get("x-bdd-deployment-revision")};
}
const rpc=(method,params)=>callExpectedDeployment(()=>rawRpc(method,params),EXPECTED);
const CALLS=[
  ["search_datasets",{query:"bevolking per gemeente",limit:3}],
  ["get_dataset",null],                                   // id taken from the search result
  ["preview_dataset",null],
  ["catalogue_overview",{}],
  ["contact_publisher",{id:"harvest:open-data-wallonie-bruxelles:entreprises-adn",issue:"question",details:"Automated draft-only release check; do not send.",language:"fr"}],
  ["real_estate_prices",{places:["Belgium"],type:"house",year:2025}],
  ["real_estate_prices",{market:"rent",places:["Belgium","Leuven"],year:2025}],
  ["belgian_statistics",{places:["Gent"],topic:"population"}],
  ["air_quality",{address:"Grote Markt 1, 1000 Brussel"}],
  ["flood_risk",{address:"Grote Markt 1, 3000 Leuven"}],
  ["river_levels",{station:"Korbeek-Dijle"}],
  ["weather",{address:"Grote Markt 1, 3000 Leuven"}],
  ["train_punctuality",{station:"Leuven"}],
  ["electricity_grid",{}],
  ["historical_statistics",{dataset:"vehicle_stock",select:"cars",area:"Gent",year_from:1985,year_to:1985}],
  ["historical_statistics",{dataset:"inland_navigation",year_from:2006,year_to:2006,scope:"total",metric:"goods_1000_t"}],
  ["query_structured_dataset",{dataset_id:"national:NodeID674",edition:"compare",scope:"houses",area:"44000",year_from:2018,year_to:2018,period:"Q1"}],
  ["bankruptcy_statistics",{month_from:BANKRUPTCY.month,month_to:BANKRUPTCY.month}],
  ["vat_enterprise_statistics",{year:2025,nace_vintage:2025,geography:"flanders",nace_section:"F"}],
  ["heritage_at_location",{address:"Markt 1, 8000 Brugge"}],
  ["zoning_at_location",{address:"Tiensesteenweg 150, 3001 Leuven"}],
  ["subsurface_at_location",{address:"Grote Markt 1, 3000 Leuven"}],
  ["search_subsurface",{record_type:"boreholes",municipality:"Leuven",limit:3}],
  ["get_subsurface_record",{id:"boring/2016-140688"}],
  ["search",{query:"luchtkwaliteit"}],
  ["fetch",null]
];
const init=await rpc("initialize",{protocolVersion:PROTOCOL,capabilities:{},clientInfo:{name:"bdd-smoke",version:"1"}});
const okInit=init.status===200&&init.body?.result?.serverInfo;
console.log((okInit?"PASS":"FAIL")+" initialize "+init.ms+"ms "+(init.body?.result?.serverInfo?.version||init.text.slice(0,120)));if(!okInit)failed++;
const list=await rpc("tools/list",{});
const names=(list.body?.result?.tools||[]).map(t=>t.name);
console.log((names.length?"PASS":"FAIL")+" tools/list "+names.length+" tools: "+names.join(", "));if(!names.length)failed++;
let datasetId=null,fetchId=null;
// Stable, small CSV fixtures (302 Walloon business rows, 130 Infrabel
// punctuality rows as of 3 December 2026), from independent publishers.
const previewIds=["harvest:open-data-wallonie-bruxelles:entreprises-adn","harvest:infrabel:nationale-stiptheid-met-afgeschafte-treinen"];
// send_feedback is only checked to refuse: a deploy must never store a note.
if(names.includes("send_feedback")){
  const r=await rpc("tools/call",{name:"send_feedback",arguments:{message:"Automated release check; must be refused.",user_confirmed:false}});
  const refused=r.status===200&&r.body?.result?.isError===true&&/^Not sent/.test(r.body.result.structuredContent?.error||JSON.parse(r.body.result.content[0].text).error);
  console.log((refused?"PASS":"FAIL")+" send_feedback refuses without the user's agreement");if(!refused)failed++;
}
const tested=new Set([...CALLS.map(([n])=>n),"send_feedback"]);
for(const n of names)if(!tested.has(n)){console.log("FAIL missing smoke case for "+n);failed++}
for(let [name,args] of CALLS){
  if(!names.includes(name)){console.log("FAIL "+name+" (not offered by this server)");failed++;continue}
  if(name==="get_dataset")args={id:datasetId};
  if(name==="preview_dataset")args={id:previewIds[0],rows:3};
  if(name==="fetch")args={id:fetchId||datasetId};
  const call=a=>EXPECTED?rpc("tools/call",{name,arguments:a}):callThroughRollout(()=>rpc("tools/call",{name,arguments:a}),name,names);
  const r=name==="preview_dataset"?await callPreviewWithFallback(id=>call({id,rows:3}),previewIds,{log:m=>{warned++;console.log(m)}}):await call(args);
  const res=r.body?.result,text=res?.content?.[0]?.text||"";let parsed=null;try{parsed=JSON.parse(text)}catch{}
  const invalid=(args?.market==="rent"&&(parsed?.places?.[0]?.leases!==151635||parsed?.places?.[1]?.median_eur!==675||parsed?.places?.[1]?.seasonality?.quarters?.[2]?.leases!==4257||parsed?.places?.[1]?.local_comparison?.adjacent?.length!==8||parsed?.places?.[1]?.budget?.annualized_including_reported_charges_eur!==8880||parsed?.places?.[1]?.purchasing_power?.real_rent?.relative_change_pct!==5.14))||!parsed||typeof parsed!=="object"||(name==="vat_enterprise_statistics"&&(parsed?.rows?.[0]?.active!==101665||parsed?.rows?.[0]?.registrations!==9980||parsed?.rows?.[0]?.deregistrations!==9290))||(name==="historical_statistics"&&(args.dataset==="vehicle_stock"?parsed?.series?.[0]?.values?.[0]?.[1]!==76921:parsed?.rows?.[0]?.value!==166447))||(name==="bankruptcy_statistics"&&(parsed?.rows?.[0]?.bankruptcies!==BANKRUPTCY.count||parsed?.rows?.[0]?.workers_total!==BANKRUPTCY.jobs))||(name==="query_structured_dataset"&&(parsed?.rows?.[0]?.status!=="zip_only"||parsed?.rows?.[0]?.zip!==939))||(name==="preview_dataset"&&(!parsed?.rows?.length||!parsed?.columns?.length))||(name==="contact_publisher"&&(parsed?.sent!==false||!parsed?.draft?.body))||(name==="real_estate_prices"&&!parsed?.places?.length);
  const err=r.status!==200||r.body?.error||res?.isError||parsed?.error||invalid;
  if(name==="search_datasets"){const items=parsed?.results||parsed?.items||[];datasetId=items[0]?.id}
  if(name==="search"){fetchId=parsed?.results?.[0]?.id}
  // An official service that is down is reported by the tool as such; that is a warning about the source, not a broken deploy.
  const msg=err?String(r.body?.error?.message||parsed?.error||(invalid?"Invalid or missing smoke response":r.text)):"",upstream=err&&name!=="preview_dataset"&&r.status===200&&/did not answer|could not be reached|try again in a minute|answered HTTP 5\d\d/i.test(msg);
  console.log((upstream?"WARN":err?"FAIL":"PASS")+" "+name+" "+r.ms+"ms "+(err?msg.slice(0,160)+(upstream?" (upstream service down; not a deploy failure)":""):text.length+" chars"));
  if(upstream)warned++;else if(err)failed++;
}
console.log(failed?failed+" failed":"all passed"+(warned?" ("+warned+" upstream warning"+(warned>1?"s":"")+")":""));
process.exit(failed?1:0);
