// Excel previews: which sheet and header row are read, dates, limits, and that only listed files of Excel-only records are reachable.
import assert from "node:assert/strict";
import { constants, deflateRawSync } from "node:zlib";
import { firstTextMember, inflateStart, readWorkbook, isWorkbookFile, WORKBOOK_BYTES } from "../workbook-preview.mjs";
import { previewDataset, getDataset, readArguments } from "../mcp-server.mjs";
import { buildRelayIndex, relayId } from "./relay-index-lib.mjs";
import { toDocs } from "./build-mcp-index.mjs";
import { makePreviewFile, proxyDatasetFile } from "../worker.mjs";
import { randomBytes } from "node:crypto";
import { NO_TABLE } from "../archive-contents.mjs";

const zip=files=>{
  const parts=[],dir=[];let at=0;
  for(const [name,text] of Object.entries(files)){
    const n=Buffer.from(name),raw=Buffer.from(text),d=deflateRawSync(raw),l=Buffer.alloc(30),c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(8,8);l.writeUInt32LE(d.length,18);l.writeUInt32LE(raw.length,22);l.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(8,10);c.writeUInt32LE(d.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(at,42);
    parts.push(l,n,d);dir.push(c,n);at+=30+n.length+d.length;
  }
  const cd=Buffer.concat(dir),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(files).length,8);e.writeUInt16LE(Object.keys(files).length,10);e.writeUInt32LE(cd.length,12);e.writeUInt32LE(at,16);
  return new Uint8Array(Buffer.concat([...parts,cd,e]));
};
const book=(sheets,{strings=[],styles="",pr="",prefix=""}={})=>zip({
  "xl/workbook.xml":`<${prefix}workbook><workbookPr ${pr}/><sheets>${sheets.map((s,i)=>`<${prefix}sheet name="${s.name}" sheetId="${i+1}"${s.hidden?' state="hidden"':""} r:id="rId${i+1}"/>`).join("")}</sheets></${prefix}workbook>`,
  "xl/_rels/workbook.xml.rels":`<Relationships>${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Target="worksheets/sheet${i+1}.xml"/>`).join("")}</Relationships>`,
  ...(styles?{"xl/styles.xml":styles}:{}),...(strings.length?{"xl/sharedStrings.xml":`<sst>${strings.map(s=>`<si>${s}</si>`).join("")}</sst>`}:{}),
  ...Object.fromEntries(sheets.map((s,i)=>["xl/worksheets/sheet"+(i+1)+".xml",`<worksheet><dimension ref="${s.ref||"A1:C9"}"/><sheetData>${s.rows}</sheetData></worksheet>`]))});
const t=(r,s)=>`<c r="${r}" t="inlineStr"><is><t>${s}</t></is></c>`,n=(r,v,s="")=>`<c r="${r}"${s?` s="${s}"`:""}><v>${v}</v></c>`,s=(r,i)=>`<c r="${r}" t="s"><v>${i}</v></c>`;
const styles='<styleSheet><numFmts><numFmt numFmtId="170" formatCode="dd/mm/yyyy"/><numFmt numFmtId="171" formatCode="#,##0.00 &quot;dm&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="171"/></cellXfs></styleSheet>';

// a cover sheet and a hidden sheet are passed over; title rows are reported; blanks stay blank; codes stay text; dates only by style
const body=[1,2,3,4].map(i=>`<row r="${i+3}">${t("A"+(i+3),"0"+i+"000")}${s("B"+(i+3),i%2)}${i===2?"":n("C"+(i+3),i*1.5)}${n("D"+(i+3),45292+i,"1")}${n("E"+(i+3),i,"2")}</row>`).join("");
const w=await readWorkbook(book([{name:"Info",rows:`<row r="1">${t("A1","Read me")}</row>`},{name:"Old",hidden:true,rows:body},{name:"Data &amp; more",ref:"A1:E7",rows:`<row r="1">${t("A1","Permits, 2024")}</row><row r="3">${["code","type","value","day","m"].map((x,i)=>t("ABCDE"[i]+"3",x)).join("")}</row>${body}`}],{styles,strings:["<t>house &amp; garden</t>","<r><t>fl</t></r><r><t>at</t></r><rPh><t>x</t></rPh>"]}),3);
assert.equal(w.sheet,"Data & more");assert.deepEqual(w.hidden,["Old"]);assert.equal(w.header_row,3);assert.deepEqual(w.above,["Permits, 2024"]);
assert.deepEqual(w.columns,[{name:"code",type:"string"},{name:"type",type:"string"},{name:"value",type:"number"},{name:"day",type:"date"},{name:"m",type:"integer"}]);
assert.deepEqual(w.rows,[["01000","flat",1.5,"2024-01-02",1],["02000","house & garden","","2024-01-03",2],["03000","flat",4.5,"2024-01-04",3]]);assert.equal(w.rows_read,4);assert.equal(w.whole_sheet_read,true);
// years as column names; prefixed elements; the 1904 calendar; no header is said, not guessed
const years=await readWorkbook(book([{name:"S",ref:"A1:C1048576",rows:`<row>${t("A1","Année")}${n("B1",2023)}${n("C1",2024)}</row><row>${t("A2","Demandes")}${n("B2",7)}${n("C2",9)}</row>`}]));
assert.deepEqual(years.columns.map(c=>c.name),["Année","2023","2024"]);assert.equal(years.declared_range,null);
const x=await readWorkbook(book([{name:"S",rows:`<x:row>${n("A1",10)}${n("B1",20)}</x:row><x:row>${n("A2",30,"1")}${n("B2",40)}</x:row>`}],{styles,pr:'date1904="1"',prefix:"x:"}));
assert.equal(x.header_row,null);assert.deepEqual(x.rows,[[10,20],["1904-01-31",40]]);
// two header rows: a group label over the years it spans, and sub-labels under a year
const cells=(r,v)=>`<row r="${r}">${v.map((x,i)=>x===""?"":typeof x==="number"?n("ABCDEFG"[i]+r,x):t("ABCDEFG"[i]+r,x)).join("")}</row>`,table=async(...v)=>readWorkbook(book([{name:"S",rows:v.map((x,i)=>cells(i+1,x)).join("")}]));
const rent=await table(["","","Mean rent","","Median rent",""],["Town","Type",2023,2024,2023,2024],["Aalter","flat",715,731,700,725],["Aalst","flat",700,720,690,715]);
assert.deepEqual(rent.columns.map(c=>c.name),["Town","Type","Mean rent | 2023","Mean rent | 2024","Median rent | 2023","Median rent | 2024"]);assert.deepEqual(rent.rows[0],["Aalter","flat",715,731,700,725]);assert.deepEqual([rent.header_row,rent.header_rows,rent.above.length],[2,2,0]);
const staff=await table(["Staff",2023,"",2024,""],["","NL","FR","NL","FR"],["A",12,5,11,4],["B",3,2,3,1]);
assert.deepEqual(staff.columns.map(c=>c.name),["Staff","2023 | NL","2023 | FR","2024 | NL","2024 | FR"]);assert.deepEqual(staff.rows[0],["A",12,5,11,4]);
const flat=await table(["Region","Name","Note"],["1","Gent","x"],["2","Brugge",""]);assert.deepEqual(flat.columns.map(c=>c.name),["Region","Name","Note"]);assert.equal(flat.rows.length,2);
// the text table a ZIP opens with, from the first bytes of the ZIP alone
const text="CD|TX|MS\n"+Array.from({length:40000},(_,i)=>`${i}|name ${i*7919%997}|${i*31%1009}`).join("\n")+"\n",packed=zip({"TF_A.txt":text,"readme.pdf":"x"});
const m=await firstTextMember(packed.subarray(0,60000),20000);assert.equal(m.name,"TF_A.txt");assert.equal(m.whole,false);assert.equal(new TextDecoder().decode(m.bytes),text.slice(0,20000));
const small=await firstTextMember(zip({"a.csv":"a;b\n1;2\n"}));assert.equal(small.whole,true);assert.equal(new TextDecoder().decode(small.bytes),"a;b\n1;2\n");
// the unpacker gives the same bytes as zlib for every block type, wherever the input stops
{const src=Buffer.from(text+"é€".repeat(500)+Array.from({length:3000},(_,i)=>String.fromCharCode(33+i*i%90)).join(""));
for(const o of [{level:9},{level:1},{level:0},{strategy:constants.Z_FIXED},{strategy:constants.Z_HUFFMAN_ONLY}]){const d=deflateRawSync(src,o),full=inflateStart(d,src.length+10);assert.equal(full.whole,true);assert.ok(Buffer.from(full.bytes).equals(src));
for(const at of [1,50,999,Math.floor(d.length/2),d.length-1]){const p=inflateStart(d.subarray(0,at),src.length+10);assert.equal(p.whole,false);assert.ok(Buffer.from(p.bytes).equals(src.subarray(0,p.bytes.length)));if(at>=d.length/2)assert.ok(p.bytes.length>src.length/4)}
const capped=inflateStart(d,1000);assert.equal(capped.whole,false);assert.ok(Buffer.from(capped.bytes).equals(src.subarray(0,1000)))}
assert.throws(()=>inflateStart(new Uint8Array([7,255,255]),100),/damaged/)}
await assert.rejects(firstTextMember(zip({"a.mdb":"x"})),/first file is \.mdb/);
// a long sheet is read only as far as needed, and says so
const long=book([{name:"L",ref:"A1:B60001",rows:`<row r="1">${t("A1","a")}${t("B1","b")}</row>`+Array.from({length:60000},(_,i)=>`<row r="${i+2}">${n("A"+(i+2),i)}${t("B"+(i+2),"x"+i)}</row>`).join("")}]),l=await readWorkbook(long,5);
assert.equal(l.rows.length,5);assert.equal(l.whole_sheet_read,false);assert.ok(l.rows_read<60);
await assert.rejects(readWorkbook(new TextEncoder().encode("<!doctype html><title>moved</title>")),/web page/);await assert.rejects(readWorkbook(long.subarray(0,5000)),/not a complete/);

// only Excel-only records list a workbook; refused hosts stay out; the browser relay does not serve it
const U="https://statbel.fgov.be/files/a.xlsx",rec=(id,distributions)=>({id,title:"Permits "+id,provider:"Statbel",dataKind:"dataset",distributions});
const X={name:"a.xlsx",format:"XLSX",url:U},C={name:"b.csv",format:"CSV",url:"https://statbel.fgov.be/files/b.csv"};
assert.ok(isWorkbookFile(X)&&!isWorkbookFile(C)&&!isWorkbookFile({format:"XLS",url:"https://a.be/a.xls"}));
const {index}=buildRelayIndex([rec("one",[X])]);assert.equal(index[relayId(U)].workbook,true);
assert.ok(!buildRelayIndex([rec("two",[X,C])]).index[relayId(U)]);assert.equal(buildRelayIndex([rec("big",[{...X,byteSize:WORKBOOK_BYTES+1}])]).index[relayId(U)].workbook,true);
assert.deepEqual(buildRelayIndex([rec("no",[{...X,url:"https://www.sodha.be/a.xlsx"}])]).index,{});
let fetched=0;assert.equal((await proxyDatasetFile(new Request("https://data.vecture.be/api/dataset-file/"+relayId(U)),{},{index,fetchImpl:async()=>{fetched++;return new Response("x")}})).status,404);assert.equal(fetched,0);
const Z={name:"a.zip",format:"ZIP",url:"https://statbel.fgov.be/files/a.zip"},both=buildRelayIndex([rec("one",[X,Z])]).index;assert.equal(both[relayId(Z.url)].archive,true);
for(const u of ["https://www.sodha.be/a.zip","https://geo.example.be/X_FILEGDB_31370.zip","https://geo.example.be/X_GEOTIFF_31370.zip"])assert.deepEqual(buildRelayIndex([rec("shape",[{...Z,url:u}])]).index,{});
const {light,detail}=toDocs(rec("one",[X]),index);assert.equal(detail.files[0].xr,relayId(U));assert.equal(detail.files[0].r,undefined);
// the tool itself: same shape as a CSV preview, and plain words when it cannot read the file
const reader={origin:"https://data.vecture.be",json:async p=>p.startsWith("/mcp/i/")?{one:0}:p.startsWith("/mcp/d/")?[light]:p.startsWith("/mcp/x/")?[detail]:null};
const file=(bytes,more={})=>async(id,max)=>{assert.equal(id,relayId(U));assert.equal(max,WORKBOOK_BYTES);return{bytes,truncated:false,totalBytes:bytes.length,contentType:"",...more}};
const p=await previewDataset(reader,{id:"one",rows:4},file(long));
assert.equal(p.error,undefined);assert.equal(p.rows.length,4);assert.deepEqual(p.rows[1],{a:1,b:"x1"});assert.equal(p.sheet,"L");assert.equal(p.header_row,1);assert.equal(p.whole_sheet_read,false);assert.match(p.note,/not the rows in the sheet/);assert.equal(p.file.url,U);
assert.equal((await getDataset(reader,{id:"one"})).preview_available,true);
const big=await previewDataset(reader,{id:"one"},file(long.subarray(0,99),{truncated:true,totalBytes:9*1024*1024}));assert.match(big.error,/larger than the 4 MB.*9 MB/);assert.equal(big.rows,undefined);
assert.match((await previewDataset(reader,{id:"one"},file(new TextEncoder().encode("<html>")))).error,/web page/);
assert.match((await previewDataset(reader,{id:"one"},file(new Uint8Array(40)))).error,/not a complete Excel workbook/);
// a record with both: the ZIP's text table first, the workbook when the ZIP holds something else
const docs=toDocs(rec("one",[X,Z]),both),reader2={...reader,json:async p=>p.startsWith("/mcp/i/")?{one:0}:p.startsWith("/mcp/d/")?[docs.light]:p.startsWith("/mcp/x/")?[docs.detail]:null};
const from=zipped=>async id=>id===relayId(Z.url)?{bytes:zipped,truncated:true,totalBytes:900000,contentType:""}:{bytes:long,truncated:false,totalBytes:long.length,contentType:""};
const zp=await previewDataset(reader2,{id:"one",rows:3},from(packed.subarray(0,60000)));
assert.equal(zp.error,undefined);assert.equal(zp.file.file_in_archive,"TF_A.txt");assert.equal(zp.file.size_bytes,900000);assert.deepEqual(zp.columns.map(c=>c.name),["CD","TX","MS"]);assert.equal(zp.rows.length,3);assert.equal(zp.whole_file_read,false);assert.match(zp.analysis.note,/unpack/);
assert.equal((await previewDataset(reader2,{id:"one"},from(zip({"a.mdb":"x"})))).sheet,"L");
const nothing=async id=>id===relayId(Z.url)?{bytes:zip({"a.mdb":"x"}),truncated:true}:{bytes:long,truncated:true,totalBytes:9e6},neither=await previewDataset(reader2,{id:"one"},nothing);assert.match(neither.error,/larger than/);assert.ok(neither.archive_error);
const searched=await previewDataset(reader2,{id:"one"},Object.assign(async(...a)=>nothing(...a),{unpack:true}));assert.match(searched.error,/larger than/);assert.match(searched.archive_error,/\.mdb/);
// other common argument names reach the argument the tool has, never over a value that was given
const P={train_number:{},ic_line:{},station:{}};
assert.deepEqual(readArguments(P,{train:"IC 1515"}).args,{train_number:"IC 1515"});assert.deepEqual(readArguments(P,{train:1,train_number:2}),{args:{train_number:2},read_as:null,unused:["train"]});
// a workbook over the limit is read in parts: same answer as reading it whole, for a fraction of the bytes
{const wide=book([{name:"Cover",rows:`<row r="1">${t("A1","Read me")}</row>`},{name:"Big",ref:"A1:C9000",rows:`<row r="1">${t("A1","a")}${t("B1","b")}${t("C1","s")}</row>`+Array.from({length:9000},(_,i)=>`<row r="${i+2}">${n("A"+(i+2),i)}${t("B"+(i+2),i<9?"x"+i:randomBytes(500).toString("base64"))}${s("C"+(i+2),i%2)}</row>`).join("")}],{strings:["<t>one</t>","<t>two</t>"]});
assert.ok(wide.length>WORKBOOK_BYTES);let asked=0;
const source={size:wide.length,read:async(a,b)=>{assert.ok(a>=0&&b<=wide.length&&b>a);asked+=b-a;return wide.subarray(a,b)}},inParts=await readWorkbook(source,5);
assert.deepEqual(inParts,await readWorkbook(wide,5));assert.equal(inParts.sheet,"Big");assert.deepEqual(inParts.rows[1],[1,"x1","two"]);assert.ok(asked<wide.length/2,asked+" of "+wide.length);
// through the Worker: only byte ranges of the listed file, each checked; a publisher without ranges gives a plain error
const ranges=[],serve=async(url,o)=>{assert.equal(url,U);const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(o.headers.range).map(Number);ranges.push([a,b]);const e=Math.min(b,wide.length-1);return new Response(wide.subarray(a,e+1),{status:206,headers:{"content-range":`bytes ${a}-${e}/${wide.length}`}})};
const q=await previewDataset(reader,{id:"one",rows:3},makePreviewFile({},{index,fetchImpl:serve}));
assert.equal(q.error,undefined);assert.equal(q.sheet,"Big");assert.deepEqual(q.rows[0],{a:0,b:"x0",s:"one"});assert.ok(ranges.some(([a])=>a>0));
const once=async(url,o)=>/^bytes=0-/.test(o.headers.range)?serve(url,o):new Response("x",{status:200});
assert.match((await previewDataset(reader,{id:"one"},makePreviewFile({},{index,fetchImpl:once}))).error,/does not serve parts/);
const outside=makePreviewFile({},{index,fetchImpl:async()=>assert.fail("not fetched")});
assert.ok((await outside.part("f_"+"0".repeat(32),0,10,100)).error);assert.ok((await outside.part(relayId(U),90,200,100)).error);assert.ok((await outside.part(relayId(U),0,9e6,1e7)).error);
await assert.rejects(readWorkbook({size:9e6,read:async(a,b)=>new Uint8Array(b-a)}),/not a complete/)}
// archives known to hold something other than a text table promise no preview
{const known=[...NO_TABLE][0];assert.deepEqual(buildRelayIndex([rec("map",[{name:"a",format:"ZIP",url:known}])]).index,{})}
console.log("workbook preview tests passed");
