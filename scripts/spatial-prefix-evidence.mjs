// Conservative byte-prefix evidence for public geospatial distributions.
// No archive extraction, external XML resolution, network calls or CRS guesses.
const MAX=32768,MAX_NAMES=8;
const short=s=>String(s??"").slice(0,120);
const cleanName=s=>short(s).replace(/[\u0000-\u001f\u007f]/g,"");
// Read only literal XML names, not expanded entities or arbitrary text.
// Remove comments and CDATA before collecting complete declarations; if
// either is truncated, discard the incomplete tail.
const qname=/^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
const literalName=s=>typeof s==="string"&&s.length<=120&&qname.test(s)?s:null;
function xmlVisible(s){
 return s.replace(/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g,"");
}
function attribute(attrs,name){
 const m=new RegExp("(?:^|\\s)"+name+"\\s*=\\s*(['\"])([^'\"<>]{1,120})\\1").exec(attrs);
 return m?m[2]:null;
}
function featureNames(s){
 const found=new Set();
 for(const m of xmlVisible(s).matchAll(/<(?:[\w.-]+:)?FeatureType\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?FeatureType\s*>/g)){
  const name=literalName(/<(?:[\w.-]+:)?Name\s*>\s*([^<>]{1,120})\s*<\/(?:[\w.-]+:)?Name\s*>/.exec(m[1])?.[1]?.trim());
  if(name)found.add(name);
  if(found.size>=MAX_NAMES)break;
 }
 return [...found];
}
function schemaElements(s){
 const found=new Map();
 for(const m of xmlVisible(s).matchAll(/<(?:[\w.-]+:)?element\b([^>]{0,2048})\/?>/g)){
  const name=literalName(attribute(m[1],"name")),type=literalName(attribute(m[1],"type"));
  if(!name)continue;
  const key=name+":"+String(type||"");
  if(!found.has(key))found.set(key,{name,...(type?{declared_type:type}:{})});
  if(found.size>=MAX_NAMES)break;
 }
 return [...found.values()];
}
function observedSrsNames(s){
 const found=new Set();
 for(const m of xmlVisible(s).matchAll(/\bsrsName\s*=\s*(['"])([^'"<>]{1,120})\1/g)){
  const v=m[2];
  if(/^(?:EPSG:\d{1,8}|urn:ogc:def:crs:[\w.:-]+|https?:\/\/www\.opengis\.net\/def\/crs\/[\w./:-]+)$/i.test(v))found.add(v);
  if(found.size>=MAX_NAMES)break;
 }
 return [...found];
}
export function spatialPrefixEvidence(input,{complete=false}={}){
 const b=Buffer.from(input.subarray(0,MAX));
 const prefix={bytes_inspected:b.length,scope:"bounded_prefix",complete_response:!!complete&&input.length<=MAX};
 const result=(kind,extra={})=>({...prefix,kind,...extra});
 if(b.length>=100&&b.subarray(0,16).toString("ascii")==="SQLite format 3\0"){
  const app=b.readUInt32BE(68);
  return result(app===0x47504b47||app===0x47503130||app===0x47503131?"geopackage_header":"sqlite_header",{application_id_hex:app.toString(16).padStart(8,"0"),note:"Database header only; layers, schema and contents not inspected."});
 }
 if(b.length>=8&&((b[0]===73&&b[1]===73)||(b[0]===77&&b[1]===77))){
  const le=b[0]===73,u16=o=>le?b.readUInt16LE(o):b.readUInt16BE(o),u32=o=>le?b.readUInt32LE(o):b.readUInt32BE(o);
  const version=u16(2);
  if(version===43)return result("bigtiff_header",{note:"BigTIFF header only; raster dimensions, georeferencing and pixel values not established."});
  if(version===42){
   const offset=u32(4),tags=new Map(),types=new Map();
   if(offset>=8&&offset+2<=b.length){
    const count=u16(offset);
    for(let i=0;i<Math.min(count,256);i++){
     const p=offset+2+i*12;if(p+12>b.length)break;
     const tag=u16(p),type=u16(p+2),n=u32(p+4);types.set(tag,type);
     if(n===1&&(type===3||type===4))tags.set(tag,type===3?u16(p+8):u32(p+8));
    }
   }
   const width=tags.get(256),height=tags.get(257);
   return result("tiff_header",{...(width&&height?{image_width:width,image_height:height}:{}),geotiff_tag_seen:[33550,33922,34264,34735,34736,34737].some(t=>types.has(t)),note:"First TIFF directory only; geospatial CRS, nodata, bands and pixel values not verified."});
  }
 }
 if(b.length>=100&&b.readInt32BE(0)===9994&&b.readInt32LE(28)===1000){
  const type=b.readInt32LE(32);
  return result("shapefile_header",{shape_type_code:type,note:"Header only; attribute sidecar, CRS, feature count and geometry validity not inspected."});
 }
 if(b.length>=4&&b.readUInt32LE(0)===0x04034b50){
  let p=0;const members=[];
  while(p+30<=b.length&&members.length<MAX_NAMES&&b.readUInt32LE(p)===0x04034b50){
   const flags=b.readUInt16LE(p+6),size=b.readUInt32LE(p+18),nl=b.readUInt16LE(p+26),el=b.readUInt16LE(p+28),start=p+30,end=start+nl+el;
   if(!nl||end>b.length)break;
   const name=cleanName(b.subarray(start,start+nl).toString("utf8"));
   // Only retain spatial/workbook member extensions, never paths or payloads.
   const ext=/\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase()||null;
   if(ext)members.push(ext);
   else members.push("other");
   if(flags&8||size===0xffffffff||end+size>b.length)break;
   p=end+size;
  }
  return result("zip_container",{member_extensions_seen:members,note:"Local ZIP headers only, no extraction or central-directory inspection. Member list and archive contents are not complete."});
 }
 // Inspect only the first XML document element; no DTD or entity expansion.
 const s=b.toString("utf8").replace(/^\uFEFF/,"").trimStart();
 const root=/^(?:<\?xml[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*){0,3}<(?:(?:[A-Za-z_][\w.-]*):)?([A-Za-z_][\w.-]*)\b([^>]{0,4096})>/.exec(s);
 if(!root)return null;
 const name=root[1],attrs=root[2];
 if(/^(?:ExceptionReport|ServiceExceptionReport|ServiceException|Exception)$/i.test(name))return result("ogc_exception",{root_element:name,note:"Service returned an exception document, not data or capabilities."});
 if(/^(?:WFS_Capabilities|WMS_Capabilities|WMT_MS_Capabilities|Capabilities)$/i.test(name)){
  const svc=/^WFS_/i.test(name)?"WFS":/^(?:WMS_|WMT_MS_)/i.test(name)?"WMS":/\bxmlns(?::\w+)?\s*=\s*["']https?:\/\/www\.opengis\.net\/wmts\//i.test(attrs)?"WMTS":/\bxmlns(?::\w+)?\s*=\s*["']https?:\/\/www\.opengis\.net\/wcs\//i.test(attrs)?"WCS":null;
  if(!svc)return null;
  const version=/\bversion\s*=\s*["']([0-9.]{1,12})["']/i.exec(attrs)?.[1];
  const names=svc==="WFS"?featureNames(s):[];
  return result("ogc_capabilities",{service:svc,...(version?{version}:{}),root_element:name,...(names.length?{advertised_feature_type_names_seen:names}:{}),note:"Capabilities root and any listed feature-type names observed in prefix; complete layer inventory, operations, schema and feature coverage are not validated."});
 }
 if(name==="FeatureCollection"&&/\bxmlns(?::[\w.-]+)?\s*=\s*["']https?:\/\/www\.opengis\.net\/(?:gml|wfs)(?:\/[^"']*)?["']/i.test(attrs))
  {const crs=observedSrsNames(s);return result("gml_feature_collection",{root_element:name,...(crs.length?{declared_srs_names_seen:crs}:{}),note:"Feature collection root and any literal srsName declarations observed; feature count, coordinate correctness, schema and completeness not established."});}
 if(name==="kml"&&/\bxmlns\s*=\s*["']https?:\/\/www\.opengis\.net\/kml\//i.test(attrs))
  return result("kml_document",{root_element:name,note:"KML root observed; geometry and coverage not inspected."});
 if(name==="schema"&&/\bxmlns(?::[\w.-]+)?\s*=\s*["']http:\/\/www\.w3\.org\/2001\/XMLSchema["']/i.test(attrs))
  {const fields=schemaElements(s);return result("xml_schema",{root_element:name,...(fields.length?{element_declarations_seen:fields}:{}),note:"Literal named element declarations in prefix, not a resolved schema, complete field list or observations."});}
 return null;
}
