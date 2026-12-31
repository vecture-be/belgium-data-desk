// A published dataset page keeps its address as long as the dataset exists; replaced addresses redirect.
import assert from "node:assert/strict";
import { buildSeoSite, selectDatasets } from "./build-seo-pages.mjs";
import { emptyMemory, loadPageMemory, writeRedirects } from "./page-memory.mjs";
import { validateSite } from "./validate-seo-site.mjs";

const ORIGIN="https://seo.example";
const mk=(id,title,over={})=>({id,title,provider:"Statbel",description:"Number of inhabitants per municipality, based on the national register. ".repeat(3),dataKind:"dataset",topic:"population",
  licenseFamily:"open",license:"CC BY",tier:"ready",officialUrl:"https://statbel.example/"+id,formats:["CSV"],distributions:[{format:"CSV",url:"https://statbel.example/"+id+".csv",name:"CSV"}],...over});
const build=(items,memory,opt={})=>{const s=buildSeoSite(items,{origin:ORIGIN,generatedAt:"2026-12-31T08:00:00Z",minPublisherPages:2,memory,...opt});assert.deepEqual(validateSite(s.files,ORIGIN),[]);return{...s,memory:JSON.parse(s.files.get("dataset-pages.json")),slugOf:id=>s.records.find(r=>r.it.id===id)?.slug}};

const weak={licenseFamily:"unknown",license:"",tier:"download"};
const items=[mk("a","Alpha population table"),mk("b","Beta population table"),mk("c","Gamma population table")];
const first=build(items,emptyMemory());
assert.equal(Object.keys(first.memory.pages).length,3);assert.equal(first.redirects.length,0);

// a lower rank or a full limit does not remove a page that was published; a new dataset still has to fit the limit
const ranked=[mk("a","Alpha population table",weak),...items.slice(1),mk("d","Delta population table")];
assert.ok(build(ranked,first.memory,{perPublisher:3}).slugOf("a"),"known page stays when its rank drops");
assert.equal(build(ranked,first.memory,{perPublisher:3}).slugOf("d"),undefined);
assert.ok(!selectDatasets(ranked,{perPublisher:3}).some(s=>s.it.id==="a"),"without the memory it would be gone");

// a second copy of the same dataset does not take the page over, even when it ranks higher
const copied=build([mk("a","Alpha population table",weak),mk("a2","Alpha population table"),...items.slice(1)],first.memory);
assert.ok(copied.slugOf("a"));assert.equal(copied.slugOf("a2"),undefined);

// new id from the publisher, a new title, and a dataset that is really gone
const changed=build([mk("a-new","Alpha population table"),mk("b","Beta residents table"),mk("z","Zeta population table")],first.memory);
assert.deepEqual(Object.fromEntries(changed.redirects),{[first.slugOf("a")]:changed.slugOf("a-new"),[first.slugOf("b")]:changed.slugOf("b")});
assert.ok(first.slugOf("c") in changed.memory.retired,"a gone dataset is remembered, not redirected");
// ... the redirect is still there one build later, and a dataset that comes back gets its page back
const later=build([mk("a-new","Alpha population table"),mk("b","Beta residents table"),items[2]],changed.memory);
assert.equal(later.redirects.length,2);assert.equal(later.slugOf("c"),first.slugOf("c"));assert.ok(!(later.slugOf("c") in later.memory.retired));
// the same title at another publisher is another dataset
assert.equal(build([mk("x","Alpha population table",{provider:"Gent"}),mk("y","Other population table",{provider:"Gent"})],first.memory).redirects.length,0);

// a publisher page stays while the publisher has a dataset
assert.ok(build([items[0]],first.memory).files.has("publishers/statbel/index.html"));
assert.ok(!build([items[0]],emptyMemory()).files.has("publishers/statbel/index.html"));

// _redirects keeps the hand-written rules and is replaced, not appended, on a second run
const once=writeRedirects("/favicon.ico /icon.svg 302\n",[["old-aaaaaa","new-bbbbbb"]]);
assert.equal(once,writeRedirects(once,[["old-aaaaaa","new-bbbbbb"]]));
assert.match(once,/^\/favicon\.ico \/icon\.svg 302\n/);assert.match(once,/\/datasets\/old-aaaaaa\/ \/datasets\/new-bbbbbb\/ 301/);
assert.equal(writeRedirects(once,[]),"/favicon.ico /icon.svg 302\n");
assert.ok(writeRedirects("",Array.from({length:3000},(_,i)=>["o"+i,"n"+i])).split("\n").length<1950,"stays under the Cloudflare rule limit");

// the live memory is used when it answers, the committed one otherwise
const live={pages:{"x-aaaaaa":"p"},retired:{},publishers:[]};
assert.deepEqual(await loadPageMemory({url:"https://x.example",fetchImpl:async()=>Response.json(live)}),live);
const warn=console.warn;console.warn=()=>{};
for(const fetchImpl of [async()=>new Response("",{status:404}),async()=>{throw new Error("down")},async()=>Response.json({pages:{}})])
  assert.ok(Object.keys((await loadPageMemory({url:"https://x.example",fetchImpl,wait:0})).pages).length>3000);
console.warn=warn;
console.log("page memory tests passed");
