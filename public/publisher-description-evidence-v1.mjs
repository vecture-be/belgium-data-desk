// Conservative extraction of explicit publisher statements, not observation
// verification. Keep the original excerpt, distinguish refresh from sampling,
// never silently convert a normal schedule into a current service guarantee.
const fold=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const sentences=s=>String(s??"").replace(/\s+/g," ").trim().split(/(?<=[.!?;])\s+(?=[A-ZÀ-ÖØ-Þ])/u);
const bounded=s=>s.length>240?s.slice(0,239)+"…":s;
const UPDATE=/\b(?:updat\w*|up te daten|geupdat\w*|vernieuw\w*|ververs\w*|bijgewerkt|bijwerk\w*|refresh\w*|actualis\w*|mise a jour|mis a jour|mettre a jour)\b/;
const NEG=/\b(?:not|never|niet|geen|jamais|pas|aucun)\b/;
const SUSPENDED=[
 /\b(?:data|dataset|gegevens|databank)\b.{0,90}\b(?:momenteel|tijdelijk|voorlopig)\b.{0,40}\b(?:niet|geen)\b.{0,35}\b(?:vernieuw\w*|geupdat\w*|bijgewerkt|ververst)\b/,
 /\b(?:updates?|refresh(?:es)?|data updates?)\b.{0,45}\b(?:are |is |have been )?(?:temporarily |currently )?(?:suspended|paused|on hold)\b/,
 /\b(?:data|dataset)\b.{0,45}\b(?:not currently|temporarily not|currently not)\b.{0,30}\b(?:updated|refreshed)\b/,
 /\b(?:mise a jour|mises a jour|actualisation)\b.{0,45}\b(?:suspendue?s?|interrompue?s?|temporairement arretee?s?)\b/
];
const INCOMPLETE=[
 /\b(?:inventaris|inventaire|inventory|dataset|gegevensbestand)\b.{0,45}\b(?:nog niet compleet|niet volledig|is incomplete|is not complete|is not exhaustive|n est pas exhaustif|n est pas complet|non exhaustif|incomplet)\b/,
 /\b(?:this|the) (?:inventory|dataset)\b.{0,30}\b(?:incomplete|non-exhaustive)\b/
];
function interval(t){
  if(!UPDATE.test(t)||NEG.test(t))return null;
  // A sentence about collection/aggregation may contain both a measurement
  // interval and an update verb. Abstain rather than attach the wrong interval.
  if(/\b(?:metingen?|measurements?|mesures?|observations?|aggregat\w*|gegroepeerd|grouped|collected|sampling|sampled)\b/.test(t)&&/\b(?:every|elke|iedere|om de|toutes? les)\b/.test(t))return null;
  const m=/\b(?:om de|elke|iedere|every|toutes? les|alle)\s+(\d{1,4})\s*(minuten?|minutes?|minute|min|uur|uren|hours?|heures?|stunden?|days?|dagen?|jours?)\b/.exec(t);
  if(m){
    const count=Number(m[1]);if(count<1)return null;
    const unit=/^(min)/.test(m[2])?"minute":/^(uur|uren|hour|heure|stunde)/.test(m[2])?"hour":"day";
    return{count,unit};
  }
  if(/\b(?:hourly|every hour|ieder uur|elk uur|chaque heure|horaire)\b/.test(t))return{count:1,unit:"hour"};
  if(/\b(?:dagelijks|iedere dag|elke dag|daily|every day|quotidien\w*|chaque jour|taglich)\b/.test(t))return{count:1,unit:"day"};
  if(/\b(?:wekelijks|iedere week|elke week|weekly|every week|hebdomadaire\w*|chaque semaine|wochentlich)\b/.test(t))return{count:1,unit:"week"};
  if(/\b(?:maandelijks|iedere maand|elke maand|monthly|every month|mensuel\w*|chaque mois)\b/.test(t))return{count:1,unit:"month"};
  return null;
}
export function publisherDescriptionEvidence(description){
  const found={};const schedules=[];
  const parts=sentences(description);
  for(const [index,sentence] of parts.entries()){
    const t=fold(sentence);
    const excerpt=bounded(sentence);
    if(!found.suspension&&!/\b(?:not|never|niet|pas)\s+(?:suspended|paused|on hold|suspendue?s?|interrompue?s?)\b/.test(t)&&SUSPENDED.some(r=>r.test(t)))found.suspension={excerpt};
    if(!found.incomplete_inventory&&INCOMPLETE.some(r=>r.test(t)))found.incomplete_inventory={excerpt};
    // A publisher may refer back to the inventory in the immediately
    // preceding sentence; only accept an explicit noun and an explicit
    // incomplete assertion, not an arbitrary "it" elsewhere in the text.
    if(!found.incomplete_inventory&&index>0&&/\b(?:inventaire|inventaris|inventory)\b/.test(fold(parts[index-1]))&&/^(?:celui ci n est pas (?:encore )?complet|deze is (?:nog )?niet volledig|this is (?:not yet complete|incomplete))\b/.test(t.replace(/[-'’]/g," ")))
      found.incomplete_inventory={excerpt:bounded(parts[index-1]+" "+sentence)};
    // Exact marker statement, not an arbitrary mention of the token.
    if(!found.missing_value_marker){
      const m=/\b(?:no data (?:value|waarde)|nodata (?:value|waarde)|missing value (?:code|marker)|ontbrekende waarde|valeur (?:manquante|nodata))\s*[:=]\s*(nan|null|-9999|-999)\b/i.exec(sentence);
      if(m)found.missing_value_marker={value:m[1],excerpt:bounded(m[0])};
    }
    if(!found.observation_gap){
      const reason=/\b(?:defect|panne|outage|malfunction|storing|failure|interruption)\b/.exec(t);
      const gap=/\b(?:geen data|geen gegevens|no data|no measurements|pas de donnees|aucune donnee)\b/g;
      let m,last=null;while((m=gap.exec(t)))if(!reason||m.index<=reason.index)last=m;
      if(reason&&last){
        // Keep the actual missing-data clause (and nearby date qualifiers),
        // not an unrelated opening paragraph when HTML flattening lost periods.
        const end=Math.min(sentence.length,reason.index+reason[0].length+60);
        const start=Math.max(0,Math.min(last.index-100,end-239));
        found.observation_gap={excerpt:(start?"…":"")+sentence.slice(start,end)+(end<sentence.length?"…":"")};
      }
    }
    const i=interval(t);
    if(i)schedules.push({...i,excerpt,normal_only:/\b(?:normally|normaal(?: gezien)?|habituellement|en temps normal|usually)\b/.test(t)});
  }
  const unique=[...new Map(schedules.map(s=>[s.count+":"+s.unit,s])).values()];
  if(unique.length===1)found.refresh_interval=unique[0];
  else if(unique.length>1)found.refresh_interval_ambiguous=true;
  return Object.keys(found).length?{...found,basis:"explicit_publisher_description",note:"Publisher statements, not independently verified coverage, cadence or current availability."}:null;
}
export function descriptionUpdateCycle(structured,evidence){
  if(!evidence)return structured;
  if(evidence.suspension)return {...structured,update_cycle_status:"publisher_reports_suspension",...(structured.update_cycle_declared===false?{update_cycle:"updates reported suspended in publisher description",update_cycle_declared:true,update_cycle_basis:"publisher_description"}:{})};
  const interval=evidence.refresh_interval;
  if(!interval||interval.normal_only||structured.update_cycle_declared!==false)return structured;
  return{update_cycle:"every "+interval.count+" "+interval.unit+(interval.count===1?"":"s"),update_cycle_declared:true,update_cycle_basis:"publisher_description"};
}
