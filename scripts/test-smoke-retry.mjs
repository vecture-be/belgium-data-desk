// The smoke test waits out a deploy that is still rolling out, and nothing else.
import assert from "node:assert/strict";
import { callThroughRollout, isRolloutMiss, isPreviewPublisherTimeout, callPreviewWithFallback, callExpectedDeployment, ROLLOUT_WAITS } from "./smoke-retry.mjs";

const unknown={status:200,body:{jsonrpc:"2.0",id:1,error:{code:-32602,message:"Unknown tool 'electricity_grid'. Available: search_datasets."}}};
const ok={status:200,body:{jsonrpc:"2.0",id:1,result:{content:[{type:"text",text:"{}"}]}}};
const listed=["search_datasets","electricity_grid"];
const seq=answers=>{let i=0;const f=async()=>answers[Math.min(i++,answers.length-1)];f.count=()=>i;return f};
const quiet={sleep:async()=>{},log:()=>{}};

assert.equal(isRolloutMiss(unknown,"electricity_grid",listed),true);
assert.equal(isRolloutMiss(unknown,"no_such_tool",listed),false,"a tool the server never listed is a real error");
assert.equal(isRolloutMiss(ok,"electricity_grid",listed),false);
assert.equal(isRolloutMiss({status:200,body:{error:{code:-32603,message:"Internal error"}}},"electricity_grid",listed),false,"other errors are not retried");

{ // the 16 Nov deploy: unknown once, then the new version answers
  const call=seq([unknown,ok]),logs=[];
  const r=await callThroughRollout(call,"electricity_grid",listed,{sleep:async()=>{},log:m=>logs.push(m)});
  assert.equal(r,ok);assert.equal(call.count(),2);
  assert.match(logs[0],/^RETRY electricity_grid: the server listed it but an instance did not know it yet \(deploy still rolling out\); asking again in 5 s$/);
}
{ // still unknown after every wait: the last answer is returned, so the smoke test fails as it should
  const call=seq([unknown]),waits=[];
  const r=await callThroughRollout(call,"electricity_grid",listed,{waits:[1,2,3],sleep:async ms=>{waits.push(ms)},log:()=>{}});
  assert.equal(r,unknown);assert.equal(call.count(),4);assert.deepEqual(waits,[1,2,3]);
}
{ // a working tool is called once
  const call=seq([ok]);await callThroughRollout(call,"electricity_grid",listed,quiet);assert.equal(call.count(),1);
}
console.log(JSON.stringify({ok:true,tests:"smoke test waits out a rolling deploy, and only that"}));

const timeout={status:200,body:{result:{isError:true,content:[{type:"text",text:JSON.stringify({error:"The publisher's file could not be read: Publisher fetch timed out."})}]}}};
const bad={status:200,body:{result:{isError:true,content:[{type:"text",text:JSON.stringify({error:"The publisher answered with a web page instead of a CSV file."})}]}}};
assert.equal(isPreviewPublisherTimeout(timeout),true);
assert.equal(isPreviewPublisherTimeout(bad),false);
assert.equal(isPreviewPublisherTimeout({status:502,body:timeout.body}),false);
assert.equal(isPreviewPublisherTimeout({status:200,body:{error:{message:"Publisher fetch timed out"}}}),false);
for(const [answers,expected,count] of [[[timeout,ok],ok,2],[[timeout,timeout],timeout,2],[[bad,ok],bad,1],[[ok],ok,1]]){
  const c=seq(answers),ids=[];
  const r=await callPreviewWithFallback(id=>{ids.push(id);return c()},["walloon","infrabel"],{log:()=>{}});
  assert.equal(r,expected);assert.equal(c.count(),count);assert.deepEqual(ids,["walloon","infrabel"].slice(0,count));
}

const revision="a".repeat(40)+".123.2",older="a".repeat(40)+".123.1";
{
  const fresh={...ok,revision},stale={...ok,revision:older},absent={...ok},logs=[];
  const c=seq([absent,stale,fresh]);
  assert.equal(await callExpectedDeployment(c,revision,{...quiet,log:m=>logs.push(m)}),fresh);
  assert.equal(c.count(),3);
  assert.match(logs[0],/received missing/);
  assert.match(logs[1],/\.123\.1/);
}
{
  const wrongAnswer={...unknown,revision},c=seq([wrongAnswer,ok]);
  assert.equal(await callExpectedDeployment(c,revision,quiet),wrongAnswer);
  assert.equal(c.count(),1,"a current-build wrong answer must not be retried");
}
{
  const c=seq([{...ok,revision:older}]);
  await assert.rejects(callExpectedDeployment(c,revision,{...quiet,waits:[1,2]}),/Deployment revision mismatch/);
  assert.equal(c.count(),3);
}
{
  const c=seq([ok]);assert.equal(await callExpectedDeployment(c,"",quiet),ok);
  await assert.rejects(callExpectedDeployment(c,"invalid",quiet),/Invalid expected/);
  assert.equal(ROLLOUT_WAITS.reduce((a,b)=>a+b,0),120000);
  assert.equal(c.count(),1);
}
