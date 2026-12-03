// Optional bounded public-source diagnostic. No production writes, no secrets.
const points=[["Antwerp",152357,212162],["Brussels",148820,170751],["Liège",235268,148935]];
const layers=["rio:no2_hmean","rio:pm25_hmean","rio:pm10_hmean","rio:o3_hmean","rio:bc_hmean"];
async function read(endpoint,q){
 const r=await fetch(endpoint+"?"+new URLSearchParams(q),{signal:AbortSignal.timeout(15000),headers:{"user-agent":"Belgium-Data-Desk/1.0 (+https://data.vecture.be)"}});
 if(!r.ok)throw Error("HTTP "+r.status);
 const j=await r.json();return (j.features||[]).map(f=>({id:f.id,properties:f.properties}));
}
async function wms(x,y,ls){
 return read("https://geo.irceline.be/wms",{service:"WMS",version:"1.3.0",request:"GetFeatureInfo",layers:ls.join(","),query_layers:ls.join(","),styles:"",crs:"EPSG:31370",bbox:[x-5,y-5,x+5,y+5].join(","),width:"1",height:"1",i:"0",j:"0",info_format:"application/json",feature_count:String(ls.length)});
}
for(const [city,x,y] of points){
 for(const [mode,ls] of [["multi",layers],["single_bc",[layers.at(-1)]],["reversed",[...layers].reverse()]]){
  try{console.log("IRCEL_RAW "+JSON.stringify({city,mode,features:await wms(x,y,ls)}))}catch(e){console.log("IRCEL_ERROR "+JSON.stringify({city,mode,error:String(e)}))}
 }
}
