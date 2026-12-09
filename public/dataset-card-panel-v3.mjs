// "About this data" in the dataset inspector: fills the grid with what the weekly check measured in the file
// (scripts/dataset-card.mjs, /cards/<shard>.json) and lists the other facts. No card means no change, not a verdict.
import { archiveEvidence, isPartitionArchive } from "./dataset-archive-v1.mjs";
import { limitedDistribution, suspectDataHeader } from "./tabular-records-v1.mjs";
import { datasetLifecycle, reviewedObservationCoverage, datasetTemporalSemantics } from "./dataset-lifecycle-v1.mjs";
const cache=new Map();
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/** Same shard function as the MCP index (mcp-server.mjs idShard): FNV-1a of the id, low byte in hex. */
export function idShard(id){
  let h=0x811c9dc5;for(let i=0;i<id.length;i++){h^=id.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
  return(h&0xff).toString(16).padStart(2,"0");
}
async function shard(k){
  if(!cache.has(k))cache.set(k,fetch("/cards/"+k+".json").then(r=>r.ok?r.json():{}).catch(()=>({})));
  return cache.get(k);
}
export async function loadCard(id){
  for(const key of [id,"curated:"+id]){const s=await shard(idShard(key));if(s[key]&&!isPartitionArchive(key)&&!limitedDistribution(s[key].file?.url)&&!suspectDataHeader((s[key].columns||[]).map(c=>c.name)))return s[key]}
  return null;
}

const KEY_LABEL={nis_code:"NIS municipality code",enterprise_number:"Enterprise number (KBO/BCE)",postcode:"Postcode",wgs84_point:"Coordinates",latitude:"Latitude",longitude:"Longitude",lambert72:"Lambert 72"};

const KEY_KINDS=new Set(Object.keys(KEY_LABEL));
const n=v=>Number(v).toLocaleString("en-GB");
// facts the grid above already states: row count, period, join keys, grain
const inGrid=e=>(e.rows!=null&&e.columns!=null)||(e.from&&e.to&&e.column&&e.min==null)||(e.kind&&KEY_KINDS.has(e.kind))||e.rows_tested!=null;
export function renderCard(c){
  if(c.validation?.status==="historical_unvalidated")return '<div class="card-measured"><h4>Historical file inspection</h4><p class="dk-note">'+esc(c.validation.note)+'</p></div>';
  // where the publisher's own metadata and the file disagree: first, on their own, so they are not read past
  const dis=(c.disagreements||[]).map(x=>'<li>'+esc(x.text)+'</li>').join("");
  const facts=(c.facts||[]).filter(x=>!inGrid(x.evidence||{})&&!x.evidence?.disagreement&&!x.evidence?.repair).map(x=>'<li>'+esc(x.text)+'</li>').join("");
  // values written in a wrong form that the desk reads the way they were meant (public/data-repair-v1.mjs)
  const rep=(c.repairs?.summary||[]).map(t=>'<li>'+esc(t)+'</li>').join("");
  const historical=c.validation?.status==="validated_historical_read"?'<p class="dk-note">'+esc(c.validation.note)+'</p>':"";
  return historical+(dis?'<div class="card-disagree"><h4>Data checks to review</h4><ul class="card-facts">'+dis+'</ul><p class="dk-note">These checks may matter for reuse. Check the reporting period and publisher documentation for your use case.</p></div>':"")+
    (rep?'<div class="card-repaired"><h4>How the desk reads this file</h4><ul class="card-facts">'+rep+'</ul><p class="dk-note">The publisher\'s file is unchanged. Load it in the SQL Lab to get a <code>_repaired</code> view with these readings applied and a <code>coordinate_repair</code> column per row.</p></div>':"")+
    (facts?'<div class="card-measured"><h4>Measured in the file</h4><ul class="card-facts">'+facts+'</ul></div>':"");
}
// Shared MCP/browser source evidence, available even without a cached file card.
export function renderReviewedSource(id,landingPage){
  const life=datasetLifecycle(id,landingPage),coverage=reviewedObservationCoverage(id,landingPage),semantics=datasetTemporalSemantics(id,landingPage);
  const archive=archiveEvidence(id);
  if(!life&&!coverage&&!semantics&&!archive)return "";
  const labels={discontinued:"Discontinued source",historical_archive:"Historical archive",current_historical_series:"Current historical series",current_near_real_time_series:"Current near-real-time series",current_derived_layer:"Current derived layer",simulated:"Simulated data — not observations"};
  const items=[];
  if(life){
    items.push("<li><b>"+esc(labels[life.status]||life.status)+"</b>"+(life.effective_date?" · "+esc(life.effective_date):"")+(life.note?" — "+esc(life.note):"")+"</li>");
    if(life.successor)items.push('<li>Successor: <a href="/?dataset='+encodeURIComponent(life.successor)+'">'+esc(life.successor)+'</a></li>');
  }
  if(coverage){
    items.push("<li>Measured observations checked in "+esc(coverage.observed_years.join(", "))+"; not full-year coverage. Reviewed "+esc(coverage.reviewed_on)+".</li>");
    if(coverage.edition_start||coverage.edition_end)items.push("<li>Publisher edition boundary: "+esc(coverage.edition_start?"from "+coverage.edition_start:"through "+coverage.edition_end)+".</li>");
  }
  if(semantics)items.push("<li>Timestamp bounds include forecast validity dates. A future timestamp does not establish a measurement.</li>");
  if(archive){items.push("<li>Publisher listed "+esc(archive.listed_partitions)+" monthly files from "+esc(archive.listed_from)+" through "+esc(archive.listed_through)+" on "+esc(archive.reviewed_on)+". Whole-month observation completeness not verified.</li>");
    const p=archive.latest_ended_calendar_month;if(p)items.push('<li>Latest ended calendar month at review: <a href="'+esc(p.url)+'" rel="noopener" target="_blank">'+esc(p.month)+' CSV</a> (completeness not verified)</li>');
    items.push("<li>Publisher-confirmed headerless CSV; Europe/Brussels local timestamps. Site IDs changed in July 2026; older IDs require a historical mapping. Repeated autumn clock labels are not necessarily duplicate observations.</li>");
    for(const ref of archive.reference_tables)items.push('<li>Reference only: <a href="'+esc(ref.url)+'" rel="noopener" target="_blank">'+esc(ref.role)+'</a></li>');}
  const source=coverage?.source||life?.source||semantics?.source||archive?.source;
  return '<div class="card-disagree"><h4>Source and time evidence</h4><ul class="card-facts">'+items.join("")+'</ul><p class="dk-note"><a href="'+esc(source)+'" target="_blank" rel="noopener">Publisher documentation</a></p></div>';
}
/** Replaces the catalogue's guesses in the "About this data" grid with what the weekly check measured in the file. */
function fillGrid(section,c){
  const set=(k,html)=>{const el=section.querySelector('[data-about="'+k+'"]');if(el)el.innerHTML=html};
  if(c.validation?.status==="historical_unvalidated"){
    set("when","historical inspection "+esc(c.profiled_at)+"; not revalidated");
    if(c.file?.historical_rows!=null)set("size",n(c.file.historical_rows)+" <em>historically reported rows; not verified</em>");
    return;
  }
  const read=c.file?.rows_exact?"the whole file":"the first "+Math.round((c.file?.bytes_read||0)/1024)+" KB";
  set("when","measured "+esc(c.profiled_at)+" from "+esc(read));
  const g=c.coverage?.grain;
  if(g&&g.rows_tested>=10){
    const cols=g.columns.map(esc).join(" × ");
    set("grain",g.unique?cols+' <em>tested on '+(g.rows_total?"the first "+n(g.rows_tested):n(g.rows_tested))+' rows</em>'
      :g.capped?'not settled <em>'+n(g.rows_tested-g.keys)+' rows still repeat after '+g.columns.length+' columns: '+cols+'</em>'
      :'not unique <em>even by '+cols+', '+n(g.rows_tested-g.keys)+' rows repeat their labels</em>');
  }
  if(c.file?.rows!=null)set("size",(c.file.rows_exact?"":"at least ")+n(c.file.rows)+" rows"+(c.columns?.length?", "+c.columns.length+" columns":""));
  const t=c.coverage?.time;if(t)set("period",esc(t.from===t.to?t.from:t.from+" to "+t.to)+' <em>column '+esc(t.column)+'</em>');
  const keys=c.coverage?.keys||[];if(keys.length)set("keys",esc([...new Set(keys.map(k=>KEY_LABEL[k.kind]||k.kind))].join(", "))+' <em>checked in the file</em>');
  // the Freshness check reads the catalogue date; when the file shows older data, say so there too
  const stale=(c.disagreements||[]).find(d=>d.kind==="declared_cadence_not_met"||d.kind==="declared_cadence_overdue");
  const li=section.querySelector('[data-check="freshness"]');
  if(stale&&li){
    li.className="trust-check warn";const mark=li.querySelector(":scope > .trust-mark");if(mark){mark.textContent="!";mark.setAttribute("aria-label","warn")}
    const span=li.querySelector(":scope > div > span");if(span)span.textContent=stale.text;
  }
}
/** Fills every [data-card-slot] in root with the card of its data-card-slot id. */
export async function fillCardSlots(root=document){
  for(const el of root.querySelectorAll("[data-card-slot]")){
    const id=el.getAttribute("data-card-slot"),c=await loadCard(id);
    if(el.getAttribute("data-card-slot")!==id)continue;   // the inspector moved on to another dataset meanwhile
    el.innerHTML=c?renderCard(c):"";
    const section=el.closest("[data-about-for]");if(c&&section)fillGrid(section,c);
  }
}
