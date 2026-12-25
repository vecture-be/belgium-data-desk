// What a ZIP file holds, and the first rows of the table inside it, for preview_dataset. A ZIP ends with a list of its files. Where the
// publisher serves parts of files, that list and then only the table are read; elsewhere the first megabytes are read from the start.
// Tables: CSV/TSV/TXT, the attribute table of a shapefile (.dbf), Excel, GeoJSON, GML and SQLite/GeoPackage. Images hold no table.
import { inflateStart } from "./workbook-preview.mjs";

/** Publishers whose ZIP files open with a text table, readable from their first bytes. */
export const opensWithText=url=>["statbel.fgov.be","opendata.fin.belgium.be"].includes(new URL(url).hostname)&&!/(?:shp|shape|gml|geojson|sqlite|gpkg|accdb)[^/]*\.zip$/i.test(url);
// the same data is often offered in several forms: the one whose table is easiest to read first, images and Esri databases last
const FORMS=[/csv|xlsx/i,/shape|shp/i,/geojson/i,/gpkg|geopackage|sqlite/i,/gml/i],LAST=/gdb|tiff?\b|_tif|raster|ecw|ascii|dwg|dxf/i;
const form=f=>{const u=decodeURIComponent(String(f.u).split("?")[0].split("/").pop().replace(/%(?![0-9a-f]{2})/gi,"%25")),i=FORMS.findIndex(r=>r.test(u));return LAST.test(u)?9:i<0?2.5:i};
export const rankArchives=files=>files.map((f,i)=>({f,i,k:form(f)})).sort((a,b)=>a.k-b.k||a.i-b.i).map(x=>x.f);
export const ZIP_FIRST_BYTES=2*1024*1024,ZIP_MAX_BYTES=8*1024*1024;
const PART=2*1024*1024,UNPACK=8*1024*1024;
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const extension=n=>/\.([a-z0-9]{1,8})$/i.exec(n)?.[1].toLowerCase()||"";
const nameOf=(b,flags)=>{if(flags&2048)return new TextDecoder().decode(b);try{return new TextDecoder("utf-8",{fatal:true}).decode(b)}catch{return new TextDecoder("windows-1252").decode(b)}};
const big=n=>n===0xffffffff?Infinity:n;   // ZIP64 keeps the real size elsewhere: treated as "very large"

/** Files named in a ZIP's closing list; `offset` is where `b` starts in the file. Null when the list is not in `b`. */
export function closingList(b,offset=0){
  const v=view(b);let e=-1;
  for(let i=b.length-22;i>=0&&i>=b.length-65557;i--)if(v.getUint32(i,true)===0x06054b50){e=i;break}
  if(e<0)return null;
  const count=v.getUint16(e+10,true),length=v.getUint32(e+12,true),out=[];
  // the list ends where the closing record (or the ZIP64 one before it) starts, whatever offset it states
  let p=v.getUint32(e+16,true)-offset;if(!(p>=0&&p+4<=b.length&&v.getUint32(p,true)===0x02014b50))p=e-length;
  if(p<0)return{missing:e+offset-length};
  while(p+46<=b.length&&v.getUint32(p,true)===0x02014b50){
    const flags=v.getUint16(p+8,true),nl=v.getUint16(p+28,true);
    out.push({name:nameOf(b.subarray(p+46,p+46+nl),flags),encrypted:!!(flags&1),method:v.getUint16(p+10,true),packed:big(v.getUint32(p+20,true)),size:big(v.getUint32(p+24,true)),at:big(v.getUint32(p+42,true))});
    p+=46+nl+v.getUint16(p+30,true)+v.getUint16(p+32,true);
  }
  return{members:out,complete:out.length>=count};
}
/** Files met reading from the start; stops at the first one whose end is not in `b`. */
export function openingFiles(b){
  const v=view(b),out=[];let p=0;
  while(p+30<=b.length&&v.getUint32(p,true)===0x04034b50){
    const flags=v.getUint16(p+6,true),nl=v.getUint16(p+26,true),streamed=!!(flags&8)&&!v.getUint32(p+18,true),packed=streamed?Infinity:big(v.getUint32(p+18,true));
    if(p+30+nl>b.length)break;
    out.push({name:nameOf(b.subarray(p+30,p+30+nl),flags),encrypted:!!(flags&1),method:v.getUint16(p+8,true),packed,size:streamed?Infinity:big(v.getUint32(p+22,true)),at:p});
    if(!Number.isFinite(packed))break;
    p+=30+nl+v.getUint16(p+28,true)+packed+(flags&8?16:0);
    if(flags&8&&p<=b.length-4&&v.getUint32(p,true)!==0x04034b50&&v.getUint32(p-4,true)===0x04034b50)p-=4;
  }
  return out;
}
const PAPER=/read.?me|lisez|leesmij|licen[cs]|metadata|metadonnee|wfsrequest|disclaimer|pas_de_donnees|schema|variables?\.|toelichting|\bnotice\b|changelog/i;
const KIND={csv:"text",tsv:"text",txt:"text",dbf:"dbf",xlsx:"xlsx",geojson:"geojson",json:"geojson",gml:"gml",sqlite:"sqlite",sqlite3:"sqlite",gpkg:"sqlite",db:"sqlite"};
const ORDER={csv:0,tsv:0,dbf:1,txt:2,xlsx:2,geojson:3,sqlite:4,sqlite3:4,gpkg:4,db:4,json:5,gml:5};
export const tableKind=name=>PAPER.test(name.split("/").pop())||/(^|\/)(__MACOSX\/|\.)/.test(name)?null:KIND[extension(name)]||null;
const wordsOf=s=>[...new Set(String(s||"").replace(/\bLn\b/g,"Lnight").replace(/([a-z])([A-Z])/g,"$1 $2").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=4&&!/^(?:data|dataset|kaart|carte|belgi|brussel|vlaander|walloni|inspire|table|shape|gpkg|latest|\d+$)/.test(w)))];
// letters two words share: from the start (6, or one whole word), or the whole of one inside the other
const shared=(x,w)=>{let n=0;while(n<x.length&&x[n]===w[n])n++;const short=Math.min(x.length,w.length);return n>=Math.min(6,short)?n:short>=6&&(w.includes(x)||x.includes(w))?short:0};
/** How well each file or table name repeats the dataset's title ("Unesco werelderfgoed - buffers" and "unesco_buffer"). A word that
 *  names one table counts in full, longer words more; a word shared by many ("noise", "erfgoed") hardly does. */
export function nameScores(names,title){
  const words=names.map(wordsOf),score=names.map(()=>0);
  for(const w of wordsOf(title)){const hit=words.map(n=>Math.max(0,...n.map(x=>shared(x,w)))),k=hit.filter(Boolean).length;hit.forEach((h,i)=>{if(h)score[i]+=h/k})}
  return score.map(x=>Math.round(x*1000)/1000);
}
/** Tables, best first: named like the dataset (one archive often serves several datasets), then the easiest form, then the largest file.
 *  In a timetable (GTFS) the stops say most. */
export function tablesIn(members,title=""){
  const base=m=>m.name.split("/").pop().toLowerCase(),gtfs=members.some(m=>base(m)==="stop_times.txt");
  const usable=members.filter(m=>tableKind(m.name)&&!m.encrypted&&[0,8].includes(m.method)&&m.size>0),score=nameScores(usable.map(m=>m.name.split("/").pop()),title);
  return usable.map((m,i)=>({...m,own:score[i]})).sort((a,b)=>(gtfs?(base(b)==="stops.txt")-(base(a)==="stops.txt"):0)||b.own-a.own||ORDER[extension(a.name)]-ORDER[extension(b.name)]||(b.size===a.size?0:b.size>a.size?1:-1));
}
/** What the archive holds, in words a person can use. */
export function describeContents(members,complete){
  const files=members.filter(m=>!m.name.endsWith("/")),types={};for(const m of files){const e=extension(m.name)||"no extension";types[e]=(types[e]||0)+1}
  return{files:files.length,...(complete?{}:{note:"Only the files at the start of the archive were seen; it may hold more."}),file_types:types,tables:files.filter(m=>tableKind(m.name)).slice(0,20).map(m=>m.name)};
}
/** Opens a ZIP: `first` = {bytes,truncated,totalBytes}; `part(from,to,total)` reads a range or answers {error}; `more()` reads up to ZIP_MAX_BYTES. */
export async function openZip(first,{part=null,more=null}={}){
  let got=first;const b=()=>got.bytes;
  if(b().length<30||view(b()).getUint32(0,true)!==0x04034b50)throw new Error(/^\s*</.test(new TextDecoder().decode(b().subarray(0,200)))?"the publisher answered with a web page instead of a ZIP file; the download link may have moved.":"the file is not a ZIP archive.");
  let list=got.truncated?null:closingList(b()),ranged=false;
  if(!list&&got.truncated&&got.totalBytes&&part){
    const size=got.totalBytes,from=Math.max(0,size-65536),tail=await part(from,size,size);
    if(!tail.error){
      list=closingList(tail.bytes,from);
      if(list?.missing>=0&&size-list.missing<=PART){const all=await part(list.missing,size,size);list=all.error?null:closingList(all.bytes,list.missing)}
      ranged=!!list?.members;
    }
  }
  if(!list?.members&&got.truncated&&more){const next=await more();if(!next.error&&next.bytes.length>got.bytes.length){got=next;if(!got.truncated)list=closingList(b())}}
  const members=list?.members||openingFiles(b()),complete=!!list?.complete;
  return{members,complete,size:got.totalBytes||(got.truncated?null:b().length),
    /** The start of one file, unpacked up to `cap` bytes: {bytes, whole}. */
    async start(m,cap){
      let raw,room=Infinity;
      if(m.at+30<=b().length&&(!ranged||m.at+30+m.packed<=b().length||b().length-m.at>=PART/2)){raw=b().subarray(m.at)}
      else if(ranged){
        const r=await part(m.at,Math.min(got.totalBytes,m.at+Math.min(PART,m.packed+4096)),got.totalBytes);if(r.error)throw new Error("the table inside the ZIP could not be read ("+r.error.replace(/\.$/,"")+").");raw=r.bytes;
      }else throw new Error("the table lies too deep in the archive to preview.");
      const v=view(raw);if(raw.length<30||v.getUint32(0,true)!==0x04034b50)throw new Error("the ZIP archive is damaged.");
      const from=30+v.getUint16(26,true)+v.getUint16(28,true);raw=raw.subarray(from,Math.min(raw.length,from+m.packed));room=Math.min(cap,Number.isFinite(m.size)?m.size:cap);
      if(!m.method)return{bytes:raw.subarray(0,room),whole:raw.length>=m.packed&&room>=m.packed};
      const r=inflateStart(raw,room);return{bytes:r.bytes,whole:r.whole||r.bytes.length===m.size};
    }};
}

const typeOf=v=>{v=v.filter(x=>x!==null&&x!==undefined&&x!=="");if(!v.length)return"string";if(v.every(x=>typeof x==="number"))return v.every(Number.isInteger)?"integer":"number";if(v.every(x=>typeof x==="boolean"))return"boolean";return v.every(x=>/^\d{4}-\d\d-\d\d(T|$)/.test(String(x)))?"date":"string"};
/** The attribute table of a shapefile (dBASE): {columns, rows, total}. */
export function readDbf(b,want){
  const v=view(b);if(b.length<65)throw new Error("the attribute table is incomplete.");
  const total=v.getUint32(4,true),head=v.getUint16(8,true),length=v.getUint16(10,true),fields=[];
  if(!length||head<33||head>b.length)throw new Error("the attribute table is damaged.");
  let at=1;const utf=new TextDecoder("utf-8",{fatal:true}),win=new TextDecoder("windows-1252");
  // files that state no code page, or a wrong one, are common: text that is valid UTF-8 is read as such
  const text=s=>{try{return utf.decode(s)}catch{return win.decode(s)}};
  for(let p=32;p+32<=head&&b[p]!==0x0d;p+=32){let n=p;while(n<p+11&&b[n])n++;const size=b[p+16]+(b[p+11]===67?b[p+17]*256:0);fields.push({name:text(b.subarray(p,n)).trim(),type:String.fromCharCode(b[p+11]),at,size});at+=size}
  if(!fields.length||at>length)throw new Error("the attribute table is damaged.");
  const value=(f,p)=>{
    const s=b.subarray(p+f.at,p+f.at+f.size);
    if(f.type==="I"&&f.size===4)return view(s).getInt32(0,true);if(f.type==="O"&&f.size===8)return view(s).getFloat64(0,true);
    const t=text(s).replace(/\0+$/,"").trim();if(!t||/^\*+$/.test(t))return null;
    if(f.type==="N"||f.type==="F"){const n=Number(t);return Number.isFinite(n)?n:t}
    if(f.type==="D")return/^\d{8}$/.test(t)?t.slice(0,4)+"-"+t.slice(4,6)+"-"+t.slice(6):t;
    if(f.type==="L")return/^[YyTt]$/.test(t)?true:/^[NnFf]$/.test(t)?false:null;
    return t;
  };
  const rows=[];for(let p=head;p+length<=b.length&&rows.length<want&&b[p]!==0x1a;p+=length)if(b[p]!==0x2a)rows.push(Object.fromEntries(fields.map(f=>[f.name,value(f,p)])));
  if(!rows.length&&total)throw new Error("the attribute table is incomplete.");
  return{columns:fields.map(f=>({name:f.name,type:typeOf(rows.map(r=>r[f.name]))})),rows,total};
}
/** Whole features at the start of a GeoJSON text that may be cut off. */
export function readGeoJsonStart(text,want){
  const open=/"features"\s*:\s*\[/.exec(text);if(!open)throw new Error("the JSON file inside the ZIP is not a list of map features.");
  const rows=[],shapes=new Set();let i=open.index+open[0].length;
  while(rows.length<want){
    while(/[\s,]/.test(text[i]||""))i++;if(text[i]!=="{")break;
    let depth=0,quoted=false,j=i;for(;j<text.length;j++){const c=text[j];if(quoted){if(c==="\\")j++;else if(c==='"')quoted=false}else if(c==='"')quoted=true;else if(c==="{")depth++;else if(c==="}"&&!--depth)break}
    if(j>=text.length)break;
    let f;try{f=JSON.parse(text.slice(i,j+1))}catch{throw new Error("the GeoJSON file is damaged.")}
    rows.push(f.properties&&typeof f.properties==="object"?f.properties:{});if(f.geometry?.type)shapes.add(f.geometry.type);i=j+1;
  }
  if(!rows.length)throw new Error("the first map feature is larger than a preview reads.");
  return{...table(rows),geometry:[...shapes]};
}
function table(rows){const names=[];for(const r of rows)for(const k of Object.keys(r))if(!names.includes(k))names.push(k);return{columns:names.map(name=>({name,type:typeOf(rows.map(r=>r[name]))})),rows}}
const unxml=s=>s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,"$1").replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi,(m,h,d,n)=>n?{amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[n.toLowerCase()]:String.fromCodePoint(Math.min(0x10ffff,parseInt(h||d,h?16:10))));
const SHAPE=/^(?:Point|MultiPoint|LineString|MultiLineString|Curve|MultiCurve|CompositeCurve|Polygon|MultiPolygon|Surface|MultiSurface|CompositeSurface|PolyhedralSurface|Solid|MultiGeometry|Envelope|boundedBy|metaDataProperty)$/;
/** Whole features at the start of a GML text: every simple element (or link) becomes a column, named by its path. */
export function readGmlStart(text,want){
  const tag=/<(\/?)([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const rows=[],kinds=[];let m,inside=false,many=false,row=null,path=[],from=0,skip=0,kind="";
  // a field may repeat thousands of times in one feature: the first ones show what it is
  const set=(k,v)=>{let n=k,j=2;while(n in row){if(j>9)return;n=k+"_"+j++}row[n]=v};
  while((m=tag.exec(text))&&rows.length<want){
    const [,close,,name,attrs,empty]=m;
    if(!inside){if(!close&&!empty&&/^(?:featureMembers?|member)$/.test(name)){inside=true;many=name==="featureMembers"}continue}
    if(!row){if(close){inside=false;continue}if(/^(?:FeatureCollection|SimpleFeatureCollection)$/.test(name)){inside=false;continue}if(empty)continue;row={};kind=name;path=[];skip=0;const id=/\bid\s*=\s*"([^"]*)"/.exec(attrs);if(id)row.gml_id=unxml(id[1]);continue}
    if(skip){if(!empty)skip+=close?-1:1;continue}
    if(!close){
      if(SHAPE.test(name)){if(!empty)skip=1;path.leaf=false;continue}
      const href=/\bhref\s*=\s*"([^"]*)"/.exec(attrs);
      if(empty){if(href)set([...path,name].join("."),unxml(href[1]));path.leaf=false;continue}
      path.push(name);path.leaf=true;path.href=href?unxml(href[1]):null;from=tag.lastIndex;continue;
    }
    if(!path.length){rows.push(row);kinds.push(kind);row=null;if(!many)inside=false;continue}
    if(path.leaf){const t=unxml(text.slice(from,m.index)).trim(),v=t||path.href;if(v)set(path.join("."),/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(v)?Number(v):v)}
    path.pop();path.leaf=false;
  }
  if(!rows.length)throw new Error("no complete map feature was found at the start of the GML file.");
  if(kinds.every(k=>/Coverage$/.test(k)))throw new Error("the GML file only describes an image map.");
  const main=kinds.reduce((a,k)=>kinds.filter(x=>x===k).length>kinds.filter(x=>x===a).length?k:a,kinds[0]),kept=rows.filter((r,i)=>kinds[i]===main).map(shorten(rows.filter((r,i)=>kinds[i]===main)));
  return{...table(kept),feature_type:main,other_types:[...new Set(kinds)].filter(k=>k!==main)};
}
// "inspireId.Identifier.localId" -> "localId" where that stays unique
function shorten(rows){
  const all=[...new Set(rows.flatMap(r=>Object.keys(r)))],short=new Map();
  for(const k of all){const p=k.split(".");let n=p.length-1;const same=c=>all.filter(x=>x===c||x.endsWith("."+c)).length>1;while(n>0&&same(p.slice(n).join(".")))n--;short.set(k,p.slice(n).join("."))}
  return r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[short.get(k),v]));
}
const SYSTEM=/^(?:sqlite_|gpkg_|rtree_|idx_|geometry_columns|spatial_ref_sys|spatialite|views_|virts_|sql_statements|data_licenses|elementarygeometries|knn|layer_styles|qgis_|geom_cols_ref|vector_layers|raster_)/i;
/** First rows of the main table of a SQLite or GeoPackage file whose start is in `b`. Pages past the end of `b` are treated as unread. */
export function readSqliteStart(b,want,title=""){
  if(new TextDecoder().decode(b.subarray(0,15))!=="SQLite format 3")throw new Error("the file is not a SQLite database.");
  const v=view(b),page=v.getUint16(16)===1?65536:v.getUint16(16),usable=page-b[20],utf=new TextDecoder(v.getUint32(56)===2?"utf-16le":v.getUint32(56)===3?"utf-16be":"utf-8");
  const varint=p=>{let n=0;for(let i=0;i<9;i++){const c=b[p+i];if(i===8)return[n*256+c,9];n=n*128+(c&127);if(c<128)return[n,i+1]}};
  const payload=(p,size)=>{
    const max=usable-35;if(size<=max)return b.subarray(p,p+size);
    const min=Math.floor((usable-12)*32/255)-23,k=min+(size-min)%(usable-4),local=k<=max?k:min;
    if(size>4*1024*1024)return null;const out=new Uint8Array(size);out.set(b.subarray(p,p+local));let n=local,next=v.getUint32(p+local);
    while(n<size){const at=(next-1)*page;if(!next||at+page>b.length)return null;const c=Math.min(usable-4,size-n);out.set(b.subarray(at+4,at+4+c),n);n+=c;next=v.getUint32(at)}
    return out;
  };
  const record=(bytes,rowid)=>{
    const d=view(bytes),vi=p=>{let n=0;for(let i=0;i<9;i++){const c=bytes[p+i];if(i===8)return[n*256+c,9];n=n*128+(c&127);if(c<128)return[n,i+1]}};
    let[head,p]=vi(0),at=head;const out=[];
    while(p<head){const[t,l]=vi(p);p+=l;
      if(t===0)out.push(null);else if(t===8||t===9)out.push(t-8);
      else if(t===7){out.push(d.getFloat64(at));at+=8}
      else if(t<=6){const n=[0,1,2,3,4,6,8][t];let x=d.getInt8(at);for(let i=1;i<n;i++)x=x*256+bytes[at+i];out.push(x);at+=n}
      else{const n=(t-(t%2?13:12))/2,s=bytes.subarray(at,at+n);out.push(t%2?utf.decode(s):s);at+=n}}
    return{rowid,values:out};
  };
  const walk=(root,limit)=>{
    const out=[];let lost=false,visited=0;
    const go=n=>{
      const at=(n-1)*page;if(!n||at+page>b.length||visited++>400){lost=true;return}
      const h=n===1?at+100:at,type=b[h],cells=v.getUint16(h+3);
      if(type===13){for(let i=0;i<cells&&out.length<limit;i++){let p=at+v.getUint16(h+8+2*i);const[size,a]=varint(p),[id,c]=varint(p+a);const bytes=payload(p+a+c,size);if(!bytes){lost=true;continue}out.push(record(bytes,id))}}
      else if(type===5){for(let i=0;i<cells&&out.length<limit;i++)go(v.getUint32(at+v.getUint16(h+12+2*i)));if(out.length<limit)go(v.getUint32(h+8))}
      else throw new Error("the database is damaged.");
    };
    go(root);return{rows:out,lost};
  };
  const tables=walk(1,2000).rows.map(r=>r.values).filter(x=>x[0]==="table"&&!SYSTEM.test(x[1])&&/^\s*CREATE\s+TABLE/i.test(x[4]||"")).map(x=>({name:x[1],root:x[3],sql:x[4]}));
  if(!tables.length)throw new Error("the database's list of tables is not at the start of the file.");
  const big=t=>{const at=(t.root-1)*page;return at+page>b.length?-1:b[at]===5?1e6+v.getUint16(at+3):v.getUint16(at+3)};
  const score=nameScores(tables.map(t=>t.name),title);tables.forEach((t,i)=>{t.own=score[i]});const ranked=[...tables].sort((x,y)=>y.own-x.own||big(y)-big(x));
  for(const t of ranked){
    // never show another subject because the table named like this dataset is out of reach
    if(t.own<ranked[0].own)break;
    if(big(t)<=0)continue;
    const cols=columnsOf(t.sql),{rows,lost}=walk(t.root,want);if(!rows.length)continue;
    const blobs=new Set();const list=rows.map(r=>Object.fromEntries(cols.map((c,i)=>{let x=r.values[i]??null;if(x===null&&c.rowid)x=r.rowid;if(x instanceof Uint8Array){blobs.add(c.name);x=null}return[c.name,x]})));
    const shown=cols.filter(c=>!blobs.has(c.name)&&!/^(?:blob|geometry|geom|(?:multi)?(?:point|polygon|linestring|surface|curve))\b/i.test(c.type));
    return{columns:shown.map(c=>({name:c.name,type:typeOf(list.map(r=>r[c.name]))})),rows:list.map(r=>Object.fromEntries(shown.map(c=>[c.name,r[c.name]]))),table:t.name,other_tables:tables.filter(x=>x!==t).map(x=>x.name).slice(0,20),lost};
  }
  throw new Error("the rows of the database lie deeper in the file than a preview reads.");
}
function columnsOf(sql){
  const body=sql.slice(sql.indexOf("(")+1,sql.lastIndexOf(")")),parts=[];let depth=0,quote="",s="";
  for(const c of body){if(quote){if(c===quote)quote="";s+=c;continue}if(c==='"'||c==="'"||c==="`"||c==="["){quote=c==="["?"]":c;s+=c;continue}if(c==="(")depth++;if(c===")")depth--;if(c===","&&!depth){parts.push(s);s=""}else s+=c}
  parts.push(s);
  return parts.map(p=>p.trim()).filter(p=>p&&!/^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(p)).map(p=>{const m=/^(?:"((?:[^"]|"")*)"|\[([^\]]*)\]|`([^`]*)`|'([^']*)'|(\S+))\s*(.*)$/s.exec(p),type=m[6]||"";return{name:(m[1]?.replace(/""/g,'"')??m[2]??m[3]??m[4]??m[5]).trim(),type,rowid:/^INTEGER\b[\s\S]*PRIMARY\s+KEY/i.test(type)}});
}
/** The table in `m` as {columns, rows, ...}; text tables and workbooks are returned as bytes for the readers that exist for them. */
export async function readMember(zip,m,want,title=""){
  const kind=tableKind(m.name);
  if(kind==="text")return{kind,...await zip.start(m,512*1024)};
  if(kind==="xlsx"){if(m.size>4*1024*1024)throw new Error("the Excel file inside the ZIP is larger than a preview reads.");const r=await zip.start(m,m.size);if(!r.whole)throw new Error("the Excel file inside the ZIP is larger than a preview reads.");return{kind,bytes:r.bytes}}
  if(kind==="dbf"){
    const r=await zip.start(m,256*1024);return{kind,...readDbf(r.bytes,want)};
  }
  let last;
  // unpack a small piece first; a detailed shape or a database needs more
  for(let cap=512*1024;;cap*=4){
    cap=Math.min(cap,UNPACK);const r=await zip.start(m,cap),end=r.whole||r.bytes.length<cap||cap>=UNPACK;
    try{const t=kind==="sqlite"?readSqliteStart(r.bytes,want,title):(kind==="gml"?readGmlStart:readGeoJsonStart)(new TextDecoder().decode(r.bytes),want);if(t.rows.length>=want||end||cap>=2*1024*1024)return{kind,...t,whole:r.whole}}catch(e){last=e;if(end)throw e}
  }
}
