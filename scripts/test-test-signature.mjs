// The checks' signature must be the one the server accepts, and only with the right token and body.
import assert from "node:assert/strict";
import { testHeaders } from "./test-signature.mjs";
import { mcpTrafficClass } from "../mcp-server.mjs";
const token="t".repeat(32),body='{"jsonrpc":"2.0"}',cls=(headers,env,b=body)=>mcpTrafficClass(new Request("https://x.example/mcp",{method:"POST",headers}),env,b);
assert.deepEqual(testHeaders(body,""),{});
assert.throws(()=>testHeaders(body,"short"),/at least 24/);
const h=testHeaders(body,token);
assert.ok(!JSON.stringify(h).includes(token),"the token is not sent");
assert.equal(await cls(h,{MCP_TEST_TOKEN:token}),"self_test");
assert.equal(await cls(h,{MCP_TEST_TOKEN:token},body+" "),"unclassified");
assert.equal(await cls(h,{MCP_TEST_TOKEN:"u".repeat(32)}),"unclassified");
assert.equal(await cls(h,{}),"unclassified");
console.log("test signature tests passed");
