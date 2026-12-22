// Headers that mark a request as our own automated check (mcp-server.mjs, mcpTrafficClass), so usage figures can leave it out.
// The token itself is never sent or printed; without one the request is simply unmarked.
import { createHmac } from "node:crypto";
export function testHeaders(body,token=process.env.BDD_TEST_TOKEN||""){
  if(!token)return{};
  if(token.length<24)throw new Error("BDD_TEST_TOKEN must have at least 24 characters");
  const timestamp=String(Math.floor(Date.now()/1000));
  return{"x-bdd-test-timestamp":timestamp,"x-bdd-test-signature":createHmac("sha256",token).update(timestamp+"\n"+body).digest("hex")};
}
