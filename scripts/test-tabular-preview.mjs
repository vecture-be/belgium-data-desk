import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { relayIdForUrl } from "../public/dataset-relay-id-v1.mjs";
import { inspectTabularInBrowser, tabularDistributionForAsset } from "../public/dataset-tabular-preview-v5.mjs";

const asset={distributions:[
  ["List of operators","http://publications.europa.eu/resource/authority/file-type/CSV","publisher-defined","see source","https://example.org/operators.csv"]
]};
assert.equal(tabularDistributionForAsset(asset)?.[4],"https://example.org/operators.csv");
assert.equal(await relayIdForUrl("https://example.org/operators.csv"),"f_"+createHash("sha256").update("https://example.org/operators.csv").digest("hex").slice(0,32));
const multilingual={distributions:[
  ["FR","CSV","","","https://www.static.favv.be/file_fr.csv"],
  ["NL","CSV","","","https://www.static.favv.be/file_nl.csv"],
  ["DE","CSV","","","https://www.static.favv.be/file_DE.csv"]
]};
assert.match(tabularDistributionForAsset(multilingual,{languages:["nl"]})?.[4],/_nl\.csv$/i);

const csv=`id;name;note
1;Alpha;ok
2;Beta;"two
lines"
3;Gamma;ok
`;
const makeResponse=body=>new Response(body,{status:200,headers:{"content-type":"text/csv","content-length":String(Buffer.byteLength(body))}});
const makeBoundedResponse=(body,total)=>new Response(body,{status:206,headers:{"content-type":"text/csv","content-range":"bytes 0-"+(Buffer.byteLength(body)-1)+"/"+total,"x-bdd-upstream-size":String(total)}});
const exact=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(csv),maxBytes:1024,maxRows:25,timeoutMs:2000});
assert.equal(exact.rowCount,3);
assert.equal(exact.rowCountKind,"exact");
assert.equal(exact.rows.length,3);
assert.deepEqual(exact.fields.map(x=>x.name),["id","name","note"]);
assert.equal(exact.rows[1].note,"two\nlines");
assert.equal(exact.delimiter,"semicolon");
const chunked=chunks=>new Response(new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(chunk);controller.close()}}),{headers:{"content-type":"text/csv"}});
await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:async()=>chunked([Uint8Array.of(80),Uint8Array.of(75,3),Uint8Array.of(4,0,10,44)])}),/ZIP\/XLSX instead of CSV/);
await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse("<!doctype html><html>Login</html>")}),/HTML instead of CSV/);

for(const [body,kind] of [["<Error>Unavailable</Error>","XML"],["[1,2]\n[3,4]\n","JSON"]]){
  await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(body)}),new RegExp(kind+" document instead of CSV"));
}
const utf16=Buffer.concat([Buffer.from([255,254]),Buffer.from("nom;valeur\nLiège;1\n","utf16le")]);
const split=await inspectTabularInBrowser(asset,{fetchImpl:async()=>chunked([utf16.slice(0,1),utf16.slice(1,3),utf16.slice(3)])});
assert.equal(split.rowCount,1);assert.equal(split.encoding,"utf-16le");assert.equal(split.rows[0].nom,"Liège");

const idProfile=exact.fields.find(x=>x.name==="id"),noteProfile=exact.fields.find(x=>x.name==="note");
assert.equal(idProfile.unique,3);
assert.equal(idProfile.duplicates,0);
assert.equal(idProfile.min,1);
assert.equal(idProfile.max,3);
assert.equal(noteProfile.unique,2);
assert.equal(noteProfile.duplicates,1);
const keyTest=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(csv),businessKey:["id"],profileColumns:false,maxRows:0,timeoutMs:2000});
assert.equal(keyTest.businessKey.exact,true);
assert.equal(keyTest.businessKey.uniqueKeys,3);
assert.equal(keyTest.businessKey.duplicateRows,0);
assert.equal(keyTest.businessKey.nullRows,0);
const boundedProxy=await inspectTabularInBrowser(asset,{fetchImpl:async url=>String(url).startsWith("/api/")?makeBoundedResponse(csv,1000000):Promise.reject(new TypeError("Failed to fetch")),maxBytes:512*1024,proxyBytes:512*1024,profileColumns:false,timeoutMs:2000});
assert.equal(boundedProxy.rowCountKind,"lower-bound");
assert.equal(boundedProxy.reportedBytes,1000000);
assert.equal(boundedProxy.transport,"proxy");
// Regression (found by the NTTS evaluation harness): the relay clamps at its ceiling and ends the stream cleanly; with no known upstream size that read is bounded, not exact.
const clamp=new Response(csv,{status:200,headers:{"content-type":"text/csv","x-bdd-range-bytes":String(Buffer.byteLength(csv)),"x-bdd-relay":"catalogue-id"}});
const clamped=await inspectTabularInBrowser(asset,{fetchImpl:async url=>String(url).startsWith("/api/")?clamp:Promise.reject(new TypeError("Failed to fetch")),maxBytes:1024,maxRows:25,timeoutMs:2000});
assert.equal(clamped.transport,"proxy");
assert.equal(clamped.rowCountKind,"lower-bound","relay read that reached the ceiling without a known size must not be labelled exact");
const smallRelay=new Response(csv,{status:200,headers:{"content-type":"text/csv","x-bdd-range-bytes":"1048576","x-bdd-relay":"catalogue-id"}});
const underCeiling=await inspectTabularInBrowser(asset,{fetchImpl:async url=>String(url).startsWith("/api/")?smallRelay:Promise.reject(new TypeError("Failed to fetch")),maxBytes:1024,maxRows:25,timeoutMs:2000});
assert.equal(underCeiling.rowCountKind,"exact","a relay read that ended well below the ceiling is complete");
const duplicateKeyTest=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(csv),businessKey:["note"],profileColumns:false,maxRows:0,timeoutMs:2000});
assert.equal(duplicateKeyTest.businessKey.exact,true);
assert.equal(duplicateKeyTest.businessKey.uniqueKeys,2);
assert.equal(duplicateKeyTest.businessKey.duplicateRows,1);

const large="id,name\n"+Array.from({length:500},(_,i)=>(i+1)+",row"+(i+1)).join("\n")+"\n";
const bounded=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(large),maxBytes:180,maxRows:25,timeoutMs:2000});
assert.equal(bounded.rowCountKind,"lower-bound");
assert.ok(bounded.rowCount>0);
assert.ok(bounded.rowCount<500);

let calls=[];
const corsThenProxy=async url=>{calls.push(String(url));if(/^\/api\/dataset-file\/f_[a-f0-9]{32}$/.test(String(url)))return makeResponse(csv);throw new TypeError("Failed to fetch")};
const proxied=await inspectTabularInBrowser(asset,{fetchImpl:corsThenProxy,timeoutMs:2000});
assert.equal(proxied.transport,"proxy");
assert.equal(proxied.rowCount,3);
assert.equal(calls.length,2);
assert.match(calls[1],/^\/api\/dataset-file\/f_[a-f0-9]{32}$/);
assert.equal(calls[1].includes("url="),false);
assert.equal(calls[1].includes("example.org"),false);

const corsFetch=async()=>{throw new TypeError("Failed to fetch")};
await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:corsFetch,timeoutMs:2000}),e=>e.code==="CORS_OR_NETWORK");

const noCsv={distributions:[["PDF","PDF","","","https://example.org/a.pdf"]]};
assert.equal(tabularDistributionForAsset(noCsv),null);

console.log(JSON.stringify({ok:true,exactRows:exact.rowCount,boundedRows:bounded.rowCount,columns:exact.fields.length}));

{
  const header='a;note;date\n1;ok;2025-01-01\n2;"first\nsecond';
  const p=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeBoundedResponse(header,10000),maxBytes:1024});
  assert.equal(p.rowCount,1);assert.equal(p.rowCountKind,"lower-bound");
  assert.equal(p.parseEvidence.partialTailDiscarded,true);
  await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse(header)}),/Malformed or incomplete delimited/);
  const c=await inspectTabularInBrowser(asset,{fetchImpl:async()=>makeResponse('a;a;a_2;__proto__\n1;2;3;4\n'),businessKey:["a"]});
  assert.deepEqual(c.rows[0],JSON.parse('{"a":"1","a_3":"2","a_2":"3","__proto__":"4"}'));
  assert.equal(c.businessKey.exact,false);
  assert.deepEqual(c.businessKey.missingFields,["a"]);
  await assert.rejects(inspectTabularInBrowser(asset,{fetchImpl:async()=>new Response(csv,{status:206,headers:{"content-range":"bytes 9-50/100"}})}),/verified initial byte range/);
  const unknown=await inspectTabularInBrowser(asset,{fetchImpl:async()=>new Response(header,{status:206,headers:{"content-range":"bytes 0-"+(Buffer.byteLength(header)-1)+"/*"}})});
  assert.equal(unknown.rowCount,1);assert.equal(unknown.rowCountKind,"lower-bound");
}
