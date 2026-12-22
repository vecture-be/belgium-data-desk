// Small, bounded structural inspection of explicit geometry fields in a
// delimited preview. No network reads, CRS guessing or topological validation.
import {spatialColumnRole} from "./column-semantics-v1.mjs";
const MAX_ROWS=64,MAX_COLUMNS=3,MAX_CHARS=16384,MAX_POSITIONS=2048;
const types=new Map([["Point",0],["MultiPoint",1],["LineString",1],["MultiLineString",2],["Polygon",2],["MultiPolygon",3]]);
const pair=/^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*$/;
function readGeometry(raw){
 const s=String(raw??"").trim();
 if(!s)return{status:"missing"};
 if(s.length>MAX_CHARS)return{status:"not_inspected_size_limit"};
 const p=pair.exec(s);
 if(p){
  const values=p.slice(1).map(Number);
  return values.every(Number.isFinite)?{status:"numeric_pair",point:values}: {status:"unrecognized"};
 }
 if(!s.startsWith("{"))return{status:"unrecognized"};
 let g;try{g=JSON.parse(s)}catch{return{status:"malformed_json"}}
 if(!g||!types.has(g.type))return{status:"unsupported_geometry_type"};
 let n=0,invalid=false,exceeded=false,bounds=[Infinity,Infinity,-Infinity,-Infinity];
 function visit(a,depth){
  if(invalid||exceeded)return;
  if(depth===0){
   if(!Array.isArray(a)||a.length<2||a.length>3||!a.every(v=>typeof v==="number"&&Number.isFinite(v))){invalid=true;return}
   if(++n>MAX_POSITIONS){exceeded=true;return}
   bounds=[Math.min(bounds[0],a[0]),Math.min(bounds[1],a[1]),Math.max(bounds[2],a[0]),Math.max(bounds[3],a[1])];
   return;
  }
  if(!Array.isArray(a)||!a.length){invalid=true;return}
  for(const v of a){visit(v,depth-1);if(invalid||exceeded)break}
 }
 visit(g.coordinates,types.get(g.type));
 if(exceeded)return{status:"not_inspected_position_limit"};
 if(invalid||!n)return{status:"malformed_coordinate_structure"};
 return{status:"geojson_coordinate_structure",type:g.type,bounds,...(g.type==="Point"?{point:g.coordinates.slice(0,2)}:{})};
}
const same=(a,b)=>Math.abs(a-b)<=1e-6;
const merge=(a,b)=>!a?b:[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
export function createSpatialSample(){
 let columns=null,checked=0,seen=0,pairs=new Map();
 return {
  observe(values,headers){
   if(!columns)columns=headers.map((name,index)=>({name,index})).filter(c=>spatialColumnRole(c.name)==="spatial_geometry_candidate").slice(0,MAX_COLUMNS).map(c=>({...c,counts:{},types:{},bounds:null}));
   if(!columns.length)return;
   seen++;
   if(checked>=MAX_ROWS)return;
   checked++;
   const parsed=columns.map(c=>{
    const v=readGeometry(values[c.index]);c.counts[v.status]=(c.counts[v.status]||0)+1;
    if(v.type)c.types[v.type]=(c.types[v.type]||0)+1;
    if(v.bounds)c.bounds=merge(c.bounds,v.bounds);
    return v;
   });
   for(let i=0;i<columns.length;i++)for(let j=0;j<columns.length;j++){
    if(i===j||parsed[i].status!=="numeric_pair"||parsed[j].type!=="Point")continue;
    const a=parsed[i].point,b=parsed[j].point,key=i+":"+j;
    const r=pairs.get(key)||{pair_column:columns[i].name,geometry_column:columns[j].name,compared_rows:0,same_axis_order:0,reversed_axis_order:0,ambiguous_equal_axes:0,mismatch:0};
    r.compared_rows++;
    const direct=same(a[0],b[0])&&same(a[1],b[1]),reverse=same(a[0],b[1])&&same(a[1],b[0]);
    if(direct&&reverse)r.ambiguous_equal_axes++;
    else if(direct)r.same_axis_order++;
    else if(reverse)r.reversed_axis_order++;
    else r.mismatch++;
    pairs.set(key,r);
   }
  },
  result({wholeFile=false,rowsRead=0}={}){
   if(!columns?.length||!checked)return null;
   const complete=wholeFile&&checked===rowsRead;
   return{scope:complete?"all_rows_of_read_file":"bounded_sample",rows_inspected:checked,rows_read:rowsRead,rows_with_geometry_fields_seen:seen,
     columns:columns.map(c=>({column:c.name,parse_counts:c.counts,...(Object.keys(c.types).length?{geojson_type_labels:c.types}:{}),...(c.bounds?{raw_coordinate_bounds_xy:c.bounds.map(x=>Math.abs(x)<1e9?Math.round(x*1e6)/1e6:x)}:{})})),
     ...(pairs.size?{paired_point_axis_evidence:[...pairs.values()],comparison_tolerance:1e-6}:{}),
     note:"Structural inspection only, using at most 64 rows and three explicitly named geometry columns. Raw x/y bounds and paired-axis comparisons do not verify a CRS, geometry validity, spatial coverage, coordinate accuracy or a complete feature count."};
  }
 };
}
