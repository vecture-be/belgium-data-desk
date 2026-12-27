// Offline tests for send_feedback (user-feedback.mjs) through the MCP handler, on node:sqlite in place of D1.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleMcp } from "../mcp-server.mjs";
import worker, { feedbackRateLimit } from "../worker.mjs";
import { FEEDBACK_LIMITS, cleanFeedback, personalDetail, sendFeedback } from "../user-feedback.mjs";

const db=new DatabaseSync(":memory:");
const d1={prepare:sql=>{let b=[];const st=()=>db.prepare(sql);return{bind(...x){b=x;return this},async run(){const r=st().run(...b);return{meta:{changes:Number(r.changes)}}},async first(){return st().get(...b)??null}}}};
const points=[],env={USER_FEEDBACK:d1,MCP_USAGE:{writeDataPoint:p=>points.push(p)}};
const call=async(args,e=env,options={})=>{
  const r=await handleMcp(new Request("https://desk.example/mcp",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"send_feedback",arguments:args}})}),e,options);
  const {result}=await r.json();return{error:result.isError?JSON.parse(result.content[0].text).error:null,out:result.structuredContent};
};
const count=()=>{try{return db.prepare("SELECT COUNT(*) n FROM feedback").get().n}catch{return 0}};
const message="I needed house prices per neighbourhood, not only per municipality.";

// nothing is stored without a clear yes, whatever the value looks like
for(const user_confirmed of [undefined,false,"true",1,null])assert.match((await call({message,user_confirmed})).error,/^Not sent/);
for(const bad of [undefined,"","short","x".repeat(FEEDBACK_LIMITS.maxChars+1),{a:1}])assert.match((await call({message:bad,user_confirmed:true})).error,/^Not sent/);
assert.match((await call({message,user_confirmed:true,about_tool:"rm -rf"})).error,/about_tool/);
assert.equal(count(),0);
// contact details are refused, ordinary figures are not
for(const s of ["mail me at jan@example.be please","bel 0475 12 34 56 aub","call +32 9 123 45 67 please","mijn nummer 85.07.30-033.28","stort op BE68 5390 0754 7034"]){assert.ok(personalDetail(s),s);assert.match((await call({message:s,user_confirmed:true})).error,/seems to contain/)}
for(const s of ["prices between 2010 and 2020, about 450 000 euro","postcodes 9000 9030 9040 are missing","NIS 44021 and 44083"])assert.equal(personalDetail(s),null,s);
assert.equal(count(),0);
// a confirmed note is stored exactly, with nothing about the sender
const ok=await call({message,about_tool:"real_estate_prices",user_confirmed:true});
assert.equal(ok.error,null);assert.match(ok.out.reference,/^BDD-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
const row={...db.prepare("SELECT * FROM feedback").get()};
assert.deepEqual(Object.keys(row).sort(),["about_tool","date","message","reference"]);
assert.equal(row.message,message);assert.equal(row.reference,ok.out.reference);assert.match(row.date,/^\d{4}-\d\d-\d\d$/);
assert.ok(points.length&&!JSON.stringify(points).includes("neighbourhood"),"usage counters never hold the text");
// the same text is stored once a day; text is data, not SQL
assert.match((await call({message,user_confirmed:true})).error,/already received/);
assert.equal((await call({message:"x'); DROP TABLE feedback;--",user_confirmed:true})).error,null);assert.equal(count(),2);
// limits: per connection, then per day, then no database
assert.match((await call({message:message+" 2",user_confirmed:true},env,{feedbackLimit:async()=>false})).error,/Too many/);
for(let i=count();i<FEEDBACK_LIMITS.perDay;i++)assert.equal((await sendFeedback(env,{message:"note number "+i,user_confirmed:true})).sent,true);
assert.match((await call({message:"one more note",user_confirmed:true})).error,/daily limit/);assert.equal(count(),FEEDBACK_LIMITS.perDay);
assert.match((await call({message,user_confirmed:true},{})).error,/does not take feedback/);
assert.match((await call({message:"storage is broken",user_confirmed:true},{USER_FEEDBACK:{prepare(){throw new Error("secret detail")}}})).error,/could not be stored/);
assert.equal(await feedbackRateLimit(new Request("https://x.example/"),{FEEDBACK_RATE_LIMITER:{limit:async()=>({success:false})}}),false);
// retention: gone before a year has passed, also when the clean-up ran just before
const DAY=86400e3,today=Date.now();
db.exec("DELETE FROM feedback");
for(const age of [0,350,357,358,400])db.prepare("INSERT INTO feedback VALUES(?,?,?,?)").run("r"+age,new Date(today-age*DAY).toISOString().slice(0,10),null,"note "+age);
const waits=[];await worker.scheduled({},env,{waitUntil:p=>waits.push(p)});await Promise.all(waits);
assert.deepEqual(db.prepare("SELECT reference FROM feedback ORDER BY date DESC").all().map(r=>r.reference),["r0","r350","r357"]);
assert.ok(FEEDBACK_LIMITS.keepDays+7<=365);assert.equal((await cleanFeedback({})).skipped,"no database");
// the privacy page promises what the code does
const privacy=readFileSync(new URL("../public/privacy.html",import.meta.url),"utf8");
assert.match(privacy,/We keep that text, the tool and the date for up to 12 months/);
console.log(JSON.stringify({ok:true,send_feedback:"consent/personal-data/limits/retention"}));
