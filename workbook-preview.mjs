// The first rows of an Excel workbook (.xlsx), for preview_dataset. An .xlsx file is a ZIP of XML parts; only the parts needed are inflated,
// and only until enough rows are read, so a large sheet costs no more than a small one. Nothing is calculated: cells hold the values the publisher saved.
const SHEETS_READ=6,PART_BYTES=3*1024*1024,SHEET_BYTES=1024*1024,LEAD_ROWS=30,MAX_COLUMNS=200;
export const WORKBOOK_BYTES=4*1024*1024;
export const isWorkbookFile=f=>/\bxlsx\b|spreadsheetml/i.test(f?.format||"")||/\.xlsx$/i.test(String(f?.url||"").split(/[?#]/)[0]);
const unxml=s=>String(s).replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi,(m,h,d,n)=>{
  if(n)return{amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[n.toLowerCase()];
  const c=parseInt(h||d,h?16:10);return c>0&&c<=0x10ffff?String.fromCodePoint(c):""});
const attr=(tag,name)=>{const m=new RegExp("(?:^|\\s)"+name+"=\"([^\"]*)\"").exec(tag);return m?unxml(m[1]):null};
/** Some writers prefix every element (<x:row>). */
const plain=xml=>xml.replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g,"<$1");
const textOf=xml=>[...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g,"").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m=>unxml(m[1])).join("");

/** Members of the ZIP, from its central directory. */
export function zipMembers(b,offset=0){
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);let e=-1;
  for(let i=b.length-22;i>=0&&i>=b.length-65557;i--)if(v.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)throw new Error("the file is not a complete Excel workbook.");
  const out=new Map(),n=v.getUint16(e+10,true);let p=v.getUint32(e+16,true)-offset;
  if(p<0)throw new Error("the workbook's file list is damaged.");
  for(let i=0;i<n;i++){
    if(p+46>b.length||v.getUint32(p,true)!==0x02014b50)throw new Error("the workbook's file list is damaged.");
    const nl=v.getUint16(p+28,true),name=new TextDecoder().decode(b.subarray(p+46,p+46+nl));
    out.set(name,{encrypted:!!(v.getUint16(p+8,true)&1),method:v.getUint16(p+10,true),size:v.getUint32(p+20,true),at:v.getUint32(p+42,true)});
    p+=46+nl+v.getUint16(p+30,true)+v.getUint16(p+32,true);
  }
  return out;
}
/** The parts of a workbook that is too large to read whole: `read(from,to)` fetches a byte range. Only the end of the file (its list of
 *  parts) and the start of the parts a preview needs are read. */
const RANGE_PART=768*1024;
async function rangeSource({size,read}){
  let tail=await read(Math.max(0,size-65536),size);const v=()=>new DataView(tail.buffer,tail.byteOffset,tail.byteLength);let e=-1;
  for(let i=tail.length-22;i>=0;i--)if(v().getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)throw new Error("the file is not a complete Excel workbook.");
  const length=v().getUint32(e+12,true),at=v().getUint32(e+16,true),start=size-tail.length;
  if(at>=size||length>2*1024*1024)throw new Error("the workbook's file list is damaged.");
  if(at<start){const head=await read(at,start),all=new Uint8Array(head.length+tail.length);all.set(head);all.set(tail,head.length);tail=all}
  return{parts:zipMembers(tail,size-tail.length),async part(m,cap,enough){
    if(m.encrypted||![0,8].includes(m.method))throw new Error("the workbook is encrypted or uses an unsupported compression.");
    // a local header repeats the name and may carry extra fields
    const b=await read(m.at,Math.min(size,m.at+m.size+1024,m.at+RANGE_PART)),d=new DataView(b.buffer,b.byteOffset,b.byteLength);
    if(b.length<30||d.getUint32(0,true)!==0x04034b50)throw new Error("a part of the workbook is damaged.");
    const from=30+d.getUint16(26,true)+d.getUint16(28,true),raw=b.subarray(from,from+m.size),complete=raw.length===m.size;
    if(!m.method)return{text:plain(new TextDecoder().decode(raw)),whole:complete};
    // a small first bite is usually enough; unpack more only when it is not
    for(let k=Math.min(cap,192*1024);;k=Math.min(cap,k*4)){const r=inflateStart(raw,k),text=new TextDecoder().decode(r.bytes);if(r.whole||r.bytes.length<k||k>=cap||enough?.(text))return{text:plain(text),whole:r.whole}}
  }};
}
/** Inflates one member as text until `enough(text)` or the byte cap; `whole` says whether the end was reached. */
async function readPart(b,m,cap,enough=null){
  if(m.encrypted||![0,8].includes(m.method))throw new Error("the workbook is encrypted or uses an unsupported compression.");
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(m.at+30>b.length||v.getUint32(m.at,true)!==0x04034b50)throw new Error("a part of the workbook is damaged.");
  const from=m.at+30+v.getUint16(m.at+26,true)+v.getUint16(m.at+28,true),raw=b.subarray(from,from+m.size);
  let at=0;const source=new ReadableStream({pull(c){if(at>=raw.length)return c.close();c.enqueue(raw.slice(at,at+=16384))}},{highWaterMark:0});
  const reader=(m.method?source.pipeThrough(new DecompressionStream("deflate-raw")):source).getReader(),dec=new TextDecoder();
  let text="",size=0,whole=false;
  for(;;){
    const {done,value}=await reader.read();if(done){whole=true;break}
    size+=value.length;text+=dec.decode(value,{stream:true});
    if(size>=cap||enough?.(text))break;
  }
  if(!whole)await reader.cancel().catch(()=>{});
  return{text:plain(text),whole};
}
const LENGTHS=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258],LENGTH_BITS=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DISTANCES=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577],DISTANCE_BITS=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CODE_ORDER=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
/** Raw DEFLATE from its start, up to `cap` bytes of output. The input may stop anywhere: what was unpacked before that is returned.
 *  DecompressionStream is not used here: with it, every archive cut off by the read limit failed in production, while complete ones worked. */
export function inflateStart(input,cap){
  const out=new Uint8Array(cap),END={};let n=0,at=0,hold=0,held=0,whole=false;
  const bits=k=>{while(held<k){if(at>=input.length)throw END;hold|=input[at++]<<held;held+=8}const v=hold&((1<<k)-1);hold>>>=k;held-=k;return v};
  const put=b=>{if(n>=cap)throw END;out[n++]=b};
  const bad=()=>{throw new Error("the ZIP archive is damaged.")};
  const codes=lengths=>{const count=new Uint16Array(16),start=new Uint16Array(16),symbol=new Uint16Array(lengths.length);for(const l of lengths)count[l]++;count[0]=0;for(let i=1;i<16;i++)start[i]=start[i-1]+count[i-1];lengths.forEach((l,i)=>{if(l)symbol[start[l]++]=i});return{count,symbol}};
  const read=({count,symbol})=>{let code=0,first=0,index=0;for(let l=1;l<16;l++){code|=bits(1);const c=count[l];if(code-c<first)return symbol[index+code-first];index+=c;first=first+c<<1;code<<=1}return bad()};
  try{
    for(let last=0;!last;){
      last=bits(1);const type=bits(2);
      if(type===0){hold=held=0;const len=bits(16),check=bits(16);if((len^0xffff)!==check)bad();for(let i=0;i<len;i++)put(bits(8));continue}
      if(type===3)bad();
      let literal,distance;
      if(type===1){literal=codes(Array.from({length:288},(_,i)=>i<144?8:i<256?9:i<280?7:8));distance=codes(new Array(30).fill(5))}
      else{
        const nl=bits(5)+257,nd=bits(5)+1,nc=bits(4)+4,lengths=new Array(19).fill(0);for(let i=0;i<nc;i++)lengths[CODE_ORDER[i]]=bits(3);
        const meta=codes(lengths),all=[];
        while(all.length<nl+nd){const s=read(meta);if(s<16)all.push(s);else{if(s===16&&!all.length)bad();const v=s===16?all.at(-1):0;for(let k=s===16?3+bits(2):s===17?3+bits(3):11+bits(7);k>0;k--)all.push(v)}}
        literal=codes(all.slice(0,nl));distance=codes(all.slice(nl,nl+nd));
      }
      for(;;){
        const s=read(literal);if(s<256){put(s);continue}if(s===256)break;if(s>285)bad();
        const len=LENGTHS[s-257]+bits(LENGTH_BITS[s-257]),d=read(distance);if(d>29)bad();const back=DISTANCES[d]+bits(DISTANCE_BITS[d]);if(back>n)bad();
        for(let i=0;i<len;i++)put(out[n-back]);
      }
    }
    whole=true;
  }catch(e){if(e!==END)throw e}
  return{bytes:out.subarray(0,n),whole};
}
const extension=n=>/\.([a-z0-9]{1,8})$/i.exec(n)?.[1].toLowerCase()||"";
/** The start of the text table a ZIP opens with, from the first bytes of the ZIP alone: {name, bytes, whole}. */
export async function firstTextMember(b,cap=64*1024){
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(b.length<30||v.getUint32(0,true)!==0x04034b50)throw new Error(/^\s*</.test(new TextDecoder().decode(b.subarray(0,200)))?"the publisher answered with a web page instead of a ZIP file; the download link may have moved.":"the file is not a ZIP archive.");
  const flags=v.getUint16(6,true),method=v.getUint16(8,true),known=v.getUint32(18,true),nl=v.getUint16(26,true),name=new TextDecoder().decode(b.subarray(30,30+nl)),from=30+nl+v.getUint16(28,true);
  if(!["txt","csv","tsv"].includes(extension(name)))throw new Error("the ZIP archive does not open with a text table"+(extension(name)?" (its first file is ."+extension(name)+")":"")+".");
  if(flags&1||![0,8].includes(method))throw new Error("the ZIP archive is encrypted or uses an unsupported compression.");
  const sized=!(flags&8),raw=b.subarray(from,sized?from+known:b.length),cut=!sized||from+known>b.length;
  // stored members need no unpacking; a cut-off archive gives the rows before the cut
  const {bytes,whole}=method?inflateStart(raw,cap):{bytes:raw.subarray(0,cap),whole:!cut&&raw.length<=cap};
  if(!bytes.length)throw new Error("the start of the text table could not be read.");
  return{name,bytes,whole};
}
const BUILTIN_DATES=new Set([14,15,16,17,22]);
function dateStyles(xml){
  const custom=new Map([...xml.matchAll(/<numFmt\s([^>]*)>/g)].map(m=>[Number(attr(m[1],"numFmtId")),attr(m[1],"formatCode")||""]));
  const xfs=/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1]||"";
  return[...xfs.matchAll(/<xf\s([^>]*)>/g)].map(m=>{const id=Number(attr(m[1],"numFmtId")),code=(custom.get(id)||"").replace(/"[^"]*"|\\.|\[[^\]]*\]/g,"");return BUILTIN_DATES.has(id)||/[yj]/i.test(code)&&/[md]/i.test(code)||/d/i.test(code)&&/m/i.test(code)});
}
function serialDate(n,d1904){
  if(!(n>=1&&n<2958466)||!d1904&&n<61)return null;
  const iso=new Date(Math.round((n-(d1904?24107:25569))*864e5)).toISOString();return iso.endsWith("T00:00:00.000Z")?iso.slice(0,10):iso.slice(0,19);
}
const columnOf=ref=>{let n=0;for(const c of /^[A-Z]+/.exec(ref||"")?.[0]||"")n=n*26+c.charCodeAt(0)-64;return n-1};
const rowsIn=(xml,whole)=>{const end=whole?xml.length:xml.lastIndexOf("</row>")+6;return[...xml.slice(0,Math.max(0,end)).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)]};
function cellsIn(row){
  const out=[];let next=0;
  for(const m of (row||"").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)){
    const ref=attr(m[1],"r"),i=ref?columnOf(ref):next;next=i+1;if(i<0||i>=MAX_COLUMNS)continue;
    const t=attr(m[1],"t")||"n",body=m[2]||"",v=/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
    if(t==="inlineStr")out[i]={v:textOf(body)};
    else if(v!==undefined)out[i]={t,v:unxml(v),s:Number(attr(m[1],"s")||0)};
  }
  return out;
}
const filled=r=>r.reduce((n,c)=>n+(c!==""&&c!=null?1:0),0);
const isYear=c=>Number.isInteger(c)&&c>=1900&&c<=2100;
/** The header is the first row with (nearly) as many filled cells as the table is wide; titles and notes above it are reported, not dropped. */
function headerRow(rows){
  const width=Math.max(0,...rows.map(filled));if(width<2)return -1;
  return rows.findIndex((r,i)=>filled(r)>=Math.max(2,Math.ceil(width*.6))&&rows.slice(i+1).some(x=>filled(x)>=2)&&r.filter(c=>typeof c==="number"&&!isYear(c)).length<=filled(r)/2&&(r.some(isYear)?r.filter(isYear).length>1||r.some(c=>typeof c==="string"&&c):true));
}
/** Tables with two header rows: group labels ("Average rent", "Median rent") above the years they span, or sub-labels under them.
 *  Returns {names, first (data row), top (first header row)}. */
function headerNames(rows,h){
  const str=c=>typeof c==="string"&&c!=="",has=c=>c!==""&&c!=null,head=rows[h],below=rows[h+1]||[],after=rows.slice(h+2,h+12);
  const spans=head.some((c,i)=>has(c)&&!has(head[i+1])&&i+1<below.length)||head.some((c,i)=>i&&has(c)&&c===head[i-1]);
  // sub-labels: a row of words only, above columns that hold numbers
  const under=below.map((c,i)=>i).filter(i=>str(below[i])),numeric=under.filter(i=>after.some(r=>typeof r[i]==="number")).length;
  const sub=spans&&under.length>=2&&below.every(c=>!has(c)||str(c))&&numeric>=Math.max(2,under.length*.6);
  const top=sub?head:rows[h-1]||[],low=sub?below:head,grouped=sub||top.filter(has).length>=2&&top.every(c=>!has(c)||str(c))&&top.some((c,i)=>has(c)&&has(low[i]));
  if(!grouped)return{names:head,first:h+1,top:h};
  let label="";const names=Array.from({length:Math.max(top.length,low.length)},(_,i)=>{if(has(top[i]))label=top[i];const l=has(low[i])?low[i]:"";return l===""?has(top[i])?top[i]:"":label!==""&&label!==l?label+" | "+l:l});
  return{names,first:sub?h+2:h+1,top:sub?h:h-1};
}
/** {sheets, sheet, columns:[{name,type}], rows:[[...]], header_row, above:[...], declared_range, rows_read, whole_sheet_read} */
export async function readWorkbook(bytes,want=10){
  const ranged=!(bytes instanceof Uint8Array),far=ranged?await rangeSource(bytes):null;
  if(!ranged&&/^(?:\ufeff)?\s*</.test(new TextDecoder().decode(bytes.subarray(0,200))))throw new Error("the publisher answered with a web page instead of an Excel file; the download link may have moved.");
  const parts=ranged?far.parts:zipMembers(bytes),open=(m,cap,enough=null)=>ranged?far.part(m,cap,enough):readPart(bytes,m,cap,enough),part=async(n,cap=PART_BYTES)=>parts.has(n)?open(parts.get(n),cap):null;
  const book=await part("xl/workbook.xml"),rels=await part("xl/_rels/workbook.xml.rels");
  if(!book||!rels)throw new Error("the file is not an Excel workbook.");
  const target=new Map([...rels.text.matchAll(/<Relationship\s([^>]*)>/g)].map(m=>{const t=attr(m[1],"Target")||"";return[attr(m[1],"Id"),t.startsWith("/")?t.slice(1):"xl/"+t.replace(/^\.\//,"")]}));
  const sheets=[...book.text.matchAll(/<sheet\s([^>]*)>/g)].map(m=>({name:attr(m[1],"name")||"",hidden:/hidden/i.test(attr(m[1],"state")||""),part:target.get(attr(m[1],"r:id")||attr(m[1],"\\w+:id"))})).filter(s=>s.part&&parts.has(s.part));
  if(!sheets.length)throw new Error("the workbook has no readable sheet.");
  const d1904=/<workbookPr\s[^>]*date1904="(?:1|true)"/.test(book.text),styles=dateStyles((await part("xl/styles.xml"))?.text||"");
  const visible=sheets.filter(s=>!s.hidden),need=want+LEAD_ROWS,seen=[];
  for(const s of(visible.length?visible:sheets).slice(0,SHEETS_READ)){
    const x=await open(parts.get(s.part),SHEET_BYTES,t=>{let n=0,i=-1;while((i=t.indexOf("row>",i+1))>=0)if(++n>need)return true;return false});
    const found=rowsIn(x.text,x.whole),raw=found.slice(0,need).map(m=>cellsIn(m[2])),at=found.map((m,i)=>Number(attr(m[1],"r"))||i+1);
    seen.push({s,raw,at,whole:x.whole&&found.length<=need,range:attr(/<dimension\s([^>]*)>/.exec(x.text)?.[1]||"","ref"),width:Math.max(0,...raw.map(r=>r.filter(Boolean).length))});
    if(seen.at(-1).width>=3&&raw.length>=5)break;
  }
  const best=seen.find(x=>x.width>=3&&x.raw.length>=5)||[...seen].sort((a,b)=>b.width*b.raw.length-a.width*a.raw.length)[0];
  if(!best?.raw.length)throw new Error("the first sheets of the workbook hold no cells.");
  const wanted=Math.max(-1,...best.raw.flat().filter(c=>c?.t==="s").map(c=>Number(c.v)));let strings=[],missing=0;
  if(wanted>=0){
    const x=parts.has("xl/sharedStrings.xml")?await open(parts.get("xl/sharedStrings.xml"),PART_BYTES,wanted<5000?t=>{let n=0,i=-1;while((i=t.indexOf("si>",i+1))>=0)n++;return n>2*wanted+4}:null):{text:""};
    strings=[...x.text.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(m=>textOf(m[1]||""));
  }
  const value=c=>{
    if(!c)return"";if(c.t===undefined||c.t==="str"||c.t==="d")return c.v;
    if(c.t==="s"){const v=strings[Number(c.v)];if(v===undefined){missing++;return null}return v}
    if(c.t==="b")return c.v==="1";if(c.t==="e")return c.v;
    const n=Number(c.v);return styles[c.s]&&serialDate(n,d1904)||(Number.isFinite(n)?n:c.v);
  };
  const rows=best.raw.map(r=>Array.from({length:r.length},(_,i)=>value(r[i]))),h=headerRow(rows);
  if(missing)throw new Error("its text table is larger than a preview reads.");
  const hd=h<0?{names:[],first:0,top:0}:headerNames(rows,h),head=hd.names,data=rows.slice(hd.first).filter(r=>filled(r)>0),width=Math.max(head.length,...data.map(r=>r.length));
  const used=new Set(),names=Array.from({length:width},(_,i)=>{let n=String(head[i]??"").replace(/\s+/g," ").trim()||"column_"+(i+1),k=n,j=2;while(used.has(k))k=n+"_"+j++;used.add(k);return k});
  const typeOf=i=>{const v=data.map(r=>r[i]).filter(x=>x!==""&&x!=null);if(!v.length)return"string";if(v.every(x=>typeof x==="number"))return v.every(Number.isInteger)?"integer":"number";if(v.every(x=>typeof x==="boolean"))return"boolean";return v.every(x=>/^\d{4}-\d\d-\d\d(T|$)/.test(x))?"date":"string"};
  return{sheets:sheets.map(s=>s.name),hidden:sheets.filter(s=>s.hidden).map(s=>s.name),sheet:best.s.name,columns:names.map((name,i)=>({name,type:typeOf(i)})),rows:data.slice(0,want),header_row:h<0?null:best.at[hd.first-1],header_rows:h<0?0:hd.first-hd.top,
    above:rows.slice(0,hd.top).map(r=>r.filter(c=>c!==""&&c!=null).join(" | ")).filter(Boolean).slice(0,6),declared_range:/(?:1048576|65536)$/.test(best.range||"")?null:best.range,rows_read:data.length,whole_sheet_read:best.whole};
}
