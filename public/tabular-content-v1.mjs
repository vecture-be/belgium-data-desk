/** Reject positively identified non-delimited formats before any CSV parsing.
 * MIME alone is not reliable. UTF-16 BOMs are supported; UTF-32 is not.
 * This is a conservative rejection test, not proof that remaining bytes are CSV. */
export function binaryPayloadKind(bytes){
  const starts=(...signature)=>signature.every((v,i)=>bytes[i]===v);
  if(starts(0x50,0x4b,3,4)||starts(0x50,0x4b,5,6)||starts(0x50,0x4b,7,8))return"ZIP/XLSX";
  if(starts(0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1))return"OLE/XLS";
  if(starts(0x25,0x50,0x44,0x46,0x2d))return"PDF";
  if(starts(0x50,0x41,0x52,0x31))return"Parquet";
  if(starts(0x1f,0x8b,8))return"gzip";
  if(starts(0x89,0x50,0x4e,0x47,13,10,26,10))return"PNG";
  if(starts(0xff,0xfe,0,0)||starts(0,0,0xfe,0xff))return"unsupported UTF-32";
  const {encoding,skip}=encodingFor(bytes),sample=new TextDecoder(encoding).decode(bytes.subarray(skip,Math.min(bytes.length,4096)),{stream:true});
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(sample))return"binary/control-byte content";
  // A 200 response labelled CSV may be a structured API error, an OGC
  // exception, or a JSON export. Reject positive textual signatures as well
  // as binary magic. In particular a one-column XML error or a JSON numeric
  // array can otherwise pass the CSV width/quote checks.
  const text=sample.trimStart();
  if(/^<(?:\?xml\b|(?:[\w.-]+:)?(?:ExceptionReport|ServiceExceptionReport|Exception|ServiceException|Error|Fault|FeatureCollection|feed|rss)\b)/i.test(text))return"XML document";
  if(/^\{\s*"[^"\r\n]+"\s*:/.test(text)||/^\[\s*\{\s*"/.test(text))return"JSON document";
  if(/^[\[{]/.test(text)){
    const lines=text.split(/\r?\n/,2);
    // Whole JSON containers or repeated JSON records, not an ordinary CSV
    // whose first field merely begins with a square bracket.
    const container=s=>{try{const v=JSON.parse(s);return v!==null&&typeof v==="object"}catch{return false}};
    if(container(text)||lines.length>1&&container(lines[0])&&/^[\[{]/.test(lines[1].trimStart()))return"JSON document";
  }
  return null;
}
export function binaryHeader(name){
  return /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(String(name??""));
}
/** Coalesce a small initial prefix so magic bytes, BOM and header delimiters
 * are not interpreted differently when network chunks split them. */
export async function* bufferedInitialChunks(reader,{minBytes=4096,onChunk=()=>{}}={}){
  let pending=[],size=0,started=false;
  const joined=()=>{if(pending.length===1)return pending[0];const b=new Uint8Array(size);let offset=0;for(const p of pending){b.set(p,offset);offset+=p.length}return b};
  for(;;){
    const {done,value}=await reader.read();
    if(done){if(pending.length)yield joined();return}
    if(!value?.length)continue;
    onChunk();
    if(started){yield value;continue}
    pending.push(value);size+=value.length;
    if(size>=minBytes){const b=joined();pending=[];started=true;yield b}
  }
}

export function encodingFor(bytes){
  if(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)return{encoding:"utf-8",skip:3};
  if(bytes[0]===0xff&&bytes[1]===0xfe)return{encoding:"utf-16le",skip:2};
  if(bytes[0]===0xfe&&bytes[1]===0xff)return{encoding:"utf-16be",skip:2};
  // stream:true: a sample that ends inside a multi-byte character (a network chunk or the 64 KiB cut splitting an "è") is not an
  // error. Without it the same UTF-8 file read as windows-1252 whenever a chunk boundary fell inside such a character.
  try{new TextDecoder("utf-8",{fatal:true}).decode(bytes.slice(0,Math.min(bytes.length,65536)),{stream:true});return{encoding:"utf-8",skip:0}}
  catch{return{encoding:"windows-1252",skip:0}}
}
