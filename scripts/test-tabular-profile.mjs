import assert from "node:assert/strict";
import {
  detectDelimiter,isTabularDistribution,parseDelimitedText,createDelimitedAccumulator,profileDelimitedDistribution,
  profileNationalTabular,reusePreviousTabularProfiles,safePublicUrl
} from "./tabular-profile.mjs";
import { thinNationalCatalogue } from "./national-dcat.mjs";

const csv=`id;name;note;amount
1;"A; B";"line 1
line 2";12,5
2;C;ok;7
`;
assert.equal(detectDelimiter(csv,{url:"x.csv"}),";");
const p=parseDelimitedText(csv,{delimiter:";"});
assert.equal(p.rowCount,2);
assert.deepEqual(p.headers,["id","name","note","amount"]);
assert.equal(p.samples[0].note,"line 1\nline 2");
assert.deepEqual(p.types,["integer","string","string","number"]);

assert.ok(safePublicUrl("https://example.org/file.csv"));
assert.equal(safePublicUrl("http://localhost/file.csv"),null);
assert.equal(safePublicUrl("http://127.0.0.1/file.csv"),null);
assert.equal(safePublicUrl("http://10.0.0.4/file.csv"),null);
assert.equal(safePublicUrl("http://192.168.1.2/file.csv"),null);
assert.equal(safePublicUrl("https://example.org:8443/file.csv"),null);
assert.equal(isTabularDistribution({format:"http://publications.europa.eu/resource/authority/file-type/CSV",url:"https://example.org/file"}),true);

const files=new Map([
  ["https://example.org/favv.csv",`operator_id;name;pap_code
1;Alpha;ACT001
2;Beta;ACT002
3;Gamma;ACT001
`],
  ["https://example.org/other.csv",`id,name
1,A
2,B
`],
  ["https://example.org/large.csv","id,name\n"+Array.from({length:2000},(_,i)=>(i+1)+",row"+(i+1)).join("\n")+"\n"]
]);
async function mockFetch(url){
  const u=String(url);
  if(u==="https://example.org/redirect.csv")return new Response(null,{status:302,headers:{location:"https://example.org/favv.csv"}});
  if(u==="https://example.org/private-redirect.csv")return new Response(null,{status:302,headers:{location:"http://127.0.0.1/secret.csv"}});
  const body=files.get(u);if(body==null)return new Response("missing",{status:404});
  return new Response(body,{status:200,headers:{"content-type":"text/csv; charset=utf-8","content-length":String(Buffer.byteLength(body)),"last-modified":"Wed, 30 Sep 2026 10:00:00 GMT","etag":"fixture"}});
}
const exact=await profileDelimitedDistribution({format:"CSV",url:"https://example.org/favv.csv"},{fetchImpl:mockFetch,maxBytes:1024*1024});
assert.equal(exact.rowCount,3);
assert.equal(exact.rowCountKind,"exact");
assert.deepEqual(exact.fields.map(x=>x.name),["operator_id","name","pap_code"]);
assert.equal(exact.previewRows.length,3);
assert.equal(exact.delimiter,"semicolon");
const {binaryPayloadKind}=await import("./tabular-profile.mjs");
for(const [bytes,kind] of [[Buffer.from([80,75,3,4,0]),"ZIP/XLSX"],[Buffer.from("%PDF-1.7"),"PDF"],[Buffer.from("PAR1"),"Parquet"],[Buffer.from([0,2,3]),"binary/control-byte content"]])assert.equal(binaryPayloadKind(bytes),kind);
assert.equal(binaryPayloadKind(Buffer.concat([Buffer.from([255,254]),Buffer.from("a;b\n1;2\n","utf16le")])),null);
assert.equal(binaryPayloadKind(Buffer.from("PK;name\n1;Liège\n")),null);

for(const body of ['{"error":"unavailable"}','[1,2,3]','[1,2]\n[3,4]\n','<error>Unavailable</error>','<?xml version="1.0"?><ogc:ExceptionReport/>']){
  assert.ok(binaryPayloadKind(Buffer.from(body)),body);
  await assert.rejects(profileDelimitedDistribution({format:"CSV",url:"https://example.org/error.csv"},{fetchImpl:async()=>new Response(body,{headers:{"content-type":"text/csv"}})}),/non-delimited payload/);
}
for(const body of ["[1,2]\n3,4\n","<5;value\n1;2\n",'id;value\n1;"[1,2]"\n',"code\nA\nB\n"])assert.equal(binaryPayloadKind(Buffer.from(body)),null,body);

await assert.rejects(profileDelimitedDistribution({format:"CSV",url:"https://example.org/binary.csv"},{fetchImpl:async()=>new Response(new ReadableStream({start(c){c.enqueue(Uint8Array.from([80]));c.enqueue(Uint8Array.from([75,3,4,0]));c.close()}}),{headers:{"content-type":"text/csv"}})}),/non-delimited payload: ZIP\/XLSX/);


const redirected=await profileDelimitedDistribution({format:"CSV",url:"https://example.org/redirect.csv"},{fetchImpl:mockFetch,maxBytes:1024*1024});
assert.equal(redirected.rowCount,3);
await assert.rejects(
  profileDelimitedDistribution({format:"CSV",url:"https://example.org/private-redirect.csv"},{fetchImpl:mockFetch}),
  /unsafe/
);

const bounded=await profileDelimitedDistribution({format:"CSV",url:"https://example.org/large.csv"},{fetchImpl:mockFetch,maxBytes:180});
assert.equal(bounded.rowCountKind,"lower-bound");
assert.ok(bounded.rowCount>0);
assert.ok(bounded.rowCount<2000);

const national={
  generatedAt:"2026-10-01T00:00:00Z",items:[
    {id:"national:favv",datasetId:"favv-afsca-operators",provider:"FAVV",distributions:[{name:"List of operators",format:"CSV",url:"https://example.org/favv.csv"}],enrichment:{score:20,reasons:[]}},
    {id:"national:other",datasetId:"other",provider:"Other",distributions:[{name:"Other",format:"CSV",url:"https://example.org/other.csv"}],enrichment:{score:20,reasons:[]}},
    {id:"national:broken",datasetId:"broken",provider:"Broken",distributions:[{name:"Broken",format:"CSV",url:"https://example.org/missing.csv"}],enrichment:{score:20,reasons:[]}}
  ]
};
const enriched=await profileNationalTabular(national,{fetchImpl:mockFetch,limit:3,concurrency:2});
const favv=enriched.items.find(x=>x.id==="national:favv");
assert.equal(favv.recordCount,3);
assert.equal(favv.recordCountKind,"exact");
assert.equal(favv.schemaOrigin,"observed-file-header");
assert.equal(favv.sampleOrigin,"profiled-file-records");
assert.deepEqual(favv.fields.map(x=>x.name),["operator_id","name","pap_code"]);
assert.equal(enriched.profileSummary.succeeded,2);
assert.equal(enriched.profileSummary.failed,1);
const broken=enriched.items.find(x=>x.id==="national:broken");
assert.equal(broken.tabularProfile.status,"failed");
assert.equal(broken.tabularProfile.sourceUrl,"https://example.org/missing.csv");
assert.match(broken.tabularProfile.error,/HTTP 404/);
const thin=thinNationalCatalogue({...enriched,health:{ok:true}});
const thinFavv=thin.items.find(x=>x.id==="national:favv");
assert.equal(thinFavv.recordCount,3);
assert.equal(thinFavv.recordCountKind,"exact");
assert.deepEqual(thinFavv.fields.map(x=>x.name),["operator_id","name","pap_code"]);
assert.equal(thinFavv.previewRows.length,3);
assert.equal(thinFavv.tabularProfile.status,"ok");
assert.equal(thin.profileSummary.succeeded,2);
const thinBroken=thin.items.find(x=>x.id==="national:broken");
assert.equal(thinBroken.tabularProfile.status,"failed");
assert.match(thinBroken.tabularProfile.error,/HTTP 404/);

const previous={items:[{
  id:"old",datasetId:"keep-me",distributions:[{url:"https://example.org/favv.csv"}],
  recordCount:3,recordCountKind:"exact",fields:[{name:"operator_id"}],previewRows:[{operator_id:"1"}],
  schemaOrigin:"observed-file-header",sampleOrigin:"profiled-file-records",tabularProfile:{status:"ok",sourceUrl:"https://example.org/favv.csv"}
}]};
const current={items:[
  {id:"new",datasetId:"keep-me",distributions:[{url:"https://example.org/favv.csv"}]},
  {id:"changed",datasetId:"changed",distributions:[{url:"https://example.org/other.csv"}]}
]};
const reused=reusePreviousTabularProfiles(current,previous);
assert.equal(reused.items[0].recordCount,3);
assert.equal(reused.items[0].tabularProfile.reusedFromSnapshot,true);
assert.equal(reused.profileSummary.reused,1);

console.log(JSON.stringify({ok:true,exactRows:exact.rowCount,boundedRows:bounded.rowCount,profiled:enriched.profileSummary.succeeded}));

// Exhaustive split positions in a source-shaped record, including CRLF,
// doubled quotes, embedded line breaks, and EOF without a newline.
const logical='a;a;a_2;__proto__\r\n1;"first\r\nsecond ""quoted""";3;safe\r\n4;5;6;last';
const expected=parseDelimitedText(logical,{delimiter:";"});
assert.deepEqual(expected.headers,["a","a_3","a_2","__proto__"]);
assert.deepEqual(expected.originalHeaders,["a","a","a_2","__proto__"]);
assert.equal(expected.samples[0].a_3,'first\r\nsecond "quoted"');
assert.equal(expected.samples[0].__proto__,"safe");
assert.equal(expected.rowCount,2);
assert.equal(expected.malformedRows,0);
for(let cut=0;cut<=logical.length;cut++){
  const acc=createDelimitedAccumulator(";");acc.push(logical.slice(0,cut));acc.push("");acc.push(logical.slice(cut));
  const result=acc.finish();
  assert.deepEqual(result,(({delimiter,...r})=>r)(expected),"chunk split "+cut);
}
const prefix='a;b\n1;ok\n2;"first\nsecond';
const boundedLogical=parseDelimitedText(prefix,{delimiter:";",complete:false});
assert.equal(boundedLogical.rowCount,1);assert.equal(boundedLogical.partialTail,true);
assert.equal(boundedLogical.malformedRows,0);
assert.equal(parseDelimitedText(prefix,{delimiter:";"}).malformedRows,1);
for(const bad of ['a;b\n1;2;3\n','a;b\n1\n','a;b\n1;un"quoted\n','a;b\n1;"x"garbage\n']){
  const result=parseDelimitedText(bad,{delimiter:";"});
  assert.equal(result.rowCount,0);assert.equal(result.malformedRows,1,bad);
}
assert.equal(parseDelimitedText('a;b\n;\n',{delimiter:";"}).rowCount,1,"explicit all-empty fields constitute a record");
assert.equal(parseDelimitedText('a;b\r1;2\r',{delimiter:";"}).rowCount,1);
const source={format:"CSV",url:"https://example.org/logical.csv"};
const partial=await profileDelimitedDistribution(source,{fetchImpl:async()=>new Response(prefix+' continued"\n3;last\n'),maxBytes:prefix.length});
assert.equal(partial.rowCount,1);assert.equal(partial.rowCountKind,"lower-bound");
await assert.rejects(profileDelimitedDistribution(source,{fetchImpl:async()=>new Response(prefix)}),/malformed delimited records/);
await assert.rejects(profileDelimitedDistribution(source,{fetchImpl:async()=>new Response("a;b\n1;2\n",{status:206,headers:{"content-range":"bytes 0-7/200"}})}),/partial HTTP/);
await assert.rejects(profileDelimitedDistribution(source,{fetchImpl:async()=>new Response("a;b\n1;2\n",{headers:{"content-length":"200"}})}),/incomplete HTTP body/);

// AWV-derived regression: a data-shaped first row must not disappear as a header.
const headerless='100038932,100038932,3.26286,50.83066,Eco Display Classic Budastraat,Vlaamse Overheid,,,Kortrijk,15,2017-09-26\n100046096,100046096,4.4561,50.9161,Machelen_1,Vlaamse Overheid,T2110001,District Vilvoorde,Machelen,15,2018-09-18\n';
const rejected=parseDelimitedText(headerless);
assert.equal(rejected.headerSuspect,true);
assert.equal(rejected.rowCount,0);
assert.ok(rejected.malformedRows);
for(let cut=0;cut<=headerless.length;cut++){
  const acc=createDelimitedAccumulator(",");acc.push(headerless.slice(0,cut));acc.push(headerless.slice(cut));
  assert.equal(acc.finish().headerSuspect,true,"header evidence must survive chunk boundaries");
}
assert.equal(parseDelimitedText("name,2020,2021,2022,2023,2024\nA,1,2,3,4,5\n").rowCount,1);
await assert.rejects(profileDelimitedDistribution(source,{fetchImpl:async()=>new Response(headerless)}),/suspected data row/);
const limitedUrl="https://example.org/ows?SERVICE=WFS&REQUEST=GetFeature&Count=10&outputFormat=CSV";
await assert.rejects(profileDelimitedDistribution({format:"CSV",url:limitedUrl},{fetchImpl:async()=>{throw new Error("must not fetch")}}),/limited API distribution/);

// Raw inspection must never silently discard the first record or infer a header.
const positional='id;date;count\r\n1;2026-11-01;0\r\n2;2026-11-01;\r\n3;"partial';
const raw=parseDelimitedText(positional,{delimiter:";",headerMode:"raw",complete:false,inferRows:0});
assert.deepEqual(raw.headers,["field_1","field_2","field_3"]);
assert.deepEqual(raw.originalHeaders,[]);
assert.equal(raw.rowCount,3);
assert.equal(raw.samples[0].field_1,"id");
assert.equal(raw.samples[1].field_3,"0");
assert.equal(raw.samples[2].field_3,"");
assert.equal(raw.partialTail,true);
for(let cut=0;cut<=positional.length;cut++){
  const a=createDelimitedAccumulator(";",{headerMode:"raw",inferRows:0});a.push(positional.slice(0,cut));a.push(positional.slice(cut));
  const {delimiter,...expected}=raw;assert.deepEqual(a.finish({complete:false}),expected);
}
assert.equal(parseDelimitedText("a;b\n1;2;3\n",{delimiter:";",headerMode:"raw"}).malformedRows,1);

{const p=parseDelimitedText('id,power\n1,230\n2,"230;400"\n',{delimiter:",",inferRows:1});
assert.deepEqual(p.types,["integer","string"]);assert.deepEqual(p.multiValueRows,[0,1]);}
