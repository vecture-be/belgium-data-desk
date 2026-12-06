// Offline unit tests for tool-definition drift and the MCP server's own tools/list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MCP_VERSION } from "../mcp-server.mjs";
import { canonical, compareTools, digest, manifest, sourceToolsList, checkReleaseVersion, liveServerVersion } from "./mcp-contract-drift.mjs";

const tool = (name, description="original") => ({
  name, title:name, description, inputSchema:{required:[],type:"object",properties:{x:{description:"An argument",type:"string"}}},
  annotations:{readOnlyHint:true}
});
const a = tool("alpha"), b = tool("beta");
assert.deepEqual(canonical({z:1,a:{d:2,b:3}}),{a:{b:3,d:2},z:1});
assert.equal(digest([a,b]),digest([JSON.parse(JSON.stringify(a)),b]));
assert.equal(digest(manifest([a,b])),digest(manifest([b,a])),"tool listing order is not semantic drift");
assert.deepEqual(compareTools([a,b],[b,a]).changed,[]);
assert.equal(compareTools([a,b],[b,a]).equal,true);
const schemaChanged = {...a,inputSchema:{...a.inputSchema,required:["x"]}};
const diff = compareTools([schemaChanged,tool("gamma")],[a,b]);
assert.deepEqual(diff.added,["gamma"]);
assert.deepEqual(diff.removed,["beta"]);
assert.deepEqual(diff.changed,[{name:"alpha",fields:["inputSchema"]}]);
assert.equal(diff.equal,false);
assert.deepEqual(compareTools([tool("alpha","new description")],[a]).changed,
  [{name:"alpha",fields:["description"]}]);
assert.throws(()=>manifest([a,a]),/duplicate MCP tool/);
assert.throws(()=>manifest({}),/tools array/);
// Public tool drift requires a strictly higher release version; unchanged definitions may reuse it.
assert.doesNotThrow(()=>checkReleaseVersion("0.6.0","0.5.1",false));
assert.doesNotThrow(()=>checkReleaseVersion("0.6.10","0.6.9",false));
assert.doesNotThrow(()=>checkReleaseVersion("0.6.0","0.6.0",true));
assert.throws(()=>checkReleaseVersion("0.6.0","0.6.0",false),/increment MCP_VERSION/);
assert.throws(()=>checkReleaseVersion("0.5.1","0.6.0",true),/must not decrease/);
assert.throws(()=>checkReleaseVersion("0.6.0","unknown",false),/stable numeric MCP version/);
const mockInitialize = async (url, options) => {
  const req = JSON.parse(options.body);
  assert.equal(req.method, "initialize");
  assert.equal(req.params.protocolVersion, "2025-06-18");
  return Response.json({jsonrpc:"2.0",id:req.id,result:{serverInfo:{version:"0.5.1"}}});
};
assert.equal(await liveServerVersion("https://example.test",mockInitialize),"0.5.1");
await assert.rejects(()=>liveServerVersion("https://example.test",async()=>Response.json({id:1,result:{}})),/serverInfo.version/);
const declared = await sourceToolsList();
const lock=JSON.parse(readFileSync(new URL("../mcp-public-contract.lock.json",import.meta.url),"utf8"));
const server=JSON.parse(readFileSync(new URL("../server.json",import.meta.url),"utf8"));
assert.equal(declared.length,lock.count,"Public tool count is frozen; explicit owner approval required");
assert.deepEqual(declared.map(t=>t.name).sort(),[...lock.names].sort(),"Public tool names are frozen");
assert.equal(digest(declared),lock.sha256,"Public tool declaration drift: do not update the lock without owner approval and marketplace review");
assert.equal(server.name,lock.server_name,"Registry identity is frozen");
assert.deepEqual(server.remotes.map(r=>r.url),[lock.endpoint],"Public MCP endpoint is frozen");
assert.equal(server.version,lock.baseline_version,"Public version changes require an owner-approved release");
assert.equal(MCP_VERSION,lock.baseline_version,"Runtime version must match the locked release");
console.log("Public MCP contract lock verified: "+lock.count+" tools, "+lock.sha256);
console.log("MCP contract-drift tests passed (" + declared.length + " tools)");
