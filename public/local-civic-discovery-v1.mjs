// Narrow, reviewed municipal catalogue intents. Phrase evidence is indexed
// separately from generic traffic, parking, bicycle and crime vocabulary.
// These keys describe metadata, never verified observations.
const subjects=[
 {id:"bicycle_counts",key:"~civicbikecounts",queries:["fietstellingen","fietstelling","fietstelpalen","fietstelpaal","fietstelgegevens","bicycle counts","bike counts","cycling counts","bicycle counters","bike counters","cyclist counts","comptages velos","comptage velos","comptages velo","comptage velo","comptages cyclistes","comptage cycliste","comptage des velos","comptage des cyclistes","radverkehrszahlung"],evidence:["bornes de comptage cyclistes","comptages statiques des flux cyclistes","automatic bicycle counts","bicycle counter history","fietstelpunt","fietstelpunten"]},
 {id:"crime_statistics",key:"~civiccrime",queries:["criminaliteitscijfers","criminaliteitsstatistieken","misdaadcijfers","crime statistics","crime figures","recorded crime","statistiques de criminalite","chiffres de criminalite"],evidence:["recorded criminal facts","statistiques policieres de criminalite","geregistreerde criminele feiten"]},
 {id:"bicycle_parking",key:"~civicbikeparking",queries:["fietsparkings","fietsparking","fietsenstallingen","fietsenstalling","bicycle parking","bike parking","cycle parking","parkings velos","parking velo","stationnement velo","stationnement des velos"],evidence:["secured parking supply for bicycles","parking for bicycles"]},
 {id:"public_toilets",key:"~civictoilets",queries:["publiek sanitair","openbaar sanitair","openbare toiletten","publieke toiletten","public toilets","public restrooms","toilettes publiques","sanitaires publics"],evidence:[]},
 {id:"low_emission_zone",key:"~civiclez",queries:["lez","lage emissie zone","lage emissiezone","lageemissiezone","low emission zone","low emission zones","zone de basses emissions","zone a faibles emissions"],evidence:[]}
];
export const civicPhrase=s=>String(s??"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
export const civicContains=(text,phrase)=>(" "+civicPhrase(text)+" ").includes(" "+civicPhrase(phrase)+" ");
export function civicSubjectKeys(title){
  return subjects.filter(s=>[...s.queries.filter(q=>q!=="lez"),...s.evidence].some(q=>civicContains(title,q))).map(s=>s.key);
}
// Accept only a subject and an exact candidate place, optionally one year.
// Do not swallow arbitrary extra qualifiers, conjunctions or year ranges.
export function localCivicIntent(query){
  const raw=String(query??"");
  if(raw.length>200||/\blez-/i.test(raw)||/\b(?:and|en|et|versus|vs)\b/i.test(raw)||/[;,]/.test(raw))return null;
  let q=civicPhrase(raw),year=null;
  const y=/ (?:in |en )?((?:18|19|20)\d{2})$/.exec(q);
  if(y){year=Number(y[1]);q=q.slice(0,y.index)}
  for(const s of subjects)for(const a of [...s.queries].sort((a,b)=>b.length-a.length)){
    let place=null;
    if(q.startsWith(a+" "))place=q.slice(a.length+1).replace(/^(?:in|of|van|de|du|a|te|pour|voor) /,"");
    else if(q.endsWith(" "+a))place=q.slice(0,-a.length-1).replace(/ (?:in|of|van|de|du|a|te|pour|voor)$/,"");
    if(place&&place.split(" ").length<=7&&!/\d/.test(place))return{subject:s.id,key:s.key,place,year,
      ...(s.id==="bicycle_counts"?{measurement_requested:!["bicycle counters","bike counters","fietstelpalen","fietstelpaal"].includes(a)}:{})};
  }
  return null;
}
export function civicTitleSupportsIntent(title,intent,description=""){
  if(!civicSubjectKeys(title).includes(intent.key))return false;
  // An inventory of counter locations is useful for a counter search, but
  // is not a measurement series. Require more than the word "comptage"
  // in the name of the counter when its title explicitly says locations.
  if(intent.measurement_requested){
    const t=civicPhrase(title);
    const locations=/\b(?:emplacements?|localisations?|locaties?|locations?|coordinates?|coordonnees|standorte|positions?|ligging|inventaris|inventory|inventaire)\b/.test(t);
    const measurements=/\b(?:chiffres|donnees|mesures|metingen|cijfers|waarden|measurements|observations|counts|tellingen|fietstellingen|intensiteit|data)\b/.test(t);
    if(locations&&!measurements)return false;
    // Some publishers use a count-like title for a point inventory. Recognize
    // narrowly explicit location-only descriptions, not incidental mentions.
    const desc=civicPhrase(description);
    const pointInventory=/\b(?:localise les points de comptage|localisation des points de comptage|locaties van (?:de )?fietstel(?:palen|punten)|locations of (?:the )?(?:bicycle |bike )?count(?:ing)? points)\b/.test(desc);
    if(pointInventory&&!measurements)return false;
  }
  return true;
}
export function localCivicGeography(doc,aliases){
  // Publisher identity and title mention are distinct. Neither proves row coverage.
  const title=aliases.some(a=>civicContains(doc.t,a));
  const publisher=/^(?:city of|ville de|ville d |stad|gemeente|commune de|commune d |municipality of) /i.test(civicPhrase(doc.p))&&aliases.some(a=>civicContains(doc.p,a));
  return title?"title_place_name":publisher?"municipal_publisher_identity":null;
}
export function civicEditionYear(title){
  const years=[...new Set(String(title??"").match(/\b(?:18|19|20)\d{2}\b/g)||[])];
  return years.length===1?Number(years[0]):null;
}

// Similar titles alone do not identify a mirror. Require identical publisher,
// title and distinctive portal slug; conflicting declared periods or licence
// evidence keep records separate. Never assert byte identity or joinability.
function portalIdentity(doc){
  try{
    const u=new URL(doc.w),m=/\/(?:explore\/dataset|catalog\/datasets)\/([^/?#]+)/i.exec(u.pathname);
    if(!m||m[1].length<12||!/[ _-]/.test(m[1]))return null;
    return JSON.stringify([civicPhrase(doc.p),civicPhrase(doc.t),m[1].toLowerCase()]);
  }catch{return null}
}
function declaredPeriod(d){return d.ym?null:d.y||null}
function compatible(a,b){
  const x=declaredPeriod(a),y=declaredPeriod(b);
  return (!x||!y||JSON.stringify(x)===JSON.stringify(y))&&
    (!a.l||!b.l||a.l===b.l)&&!a.lc&&!b.lc;
}
function sourcePriority(d){return /^harvest:city-of-|^harvest:gemeente-|^harvest:ville-de-/i.test(d.id)?2:/^harvest:/.test(d.id)?1:0}
export function groupCivicRecords(matched){
  const out=[],byIdentity=new Map();
  for(const entry of matched){
    const key=portalIdentity(entry.d),groups=key?byIdentity.get(key)||[]:[];
    const g=groups.find(g=>g.entries.every(e=>compatible(e.d,entry.d)));
    if(g){g.entries.push(entry);continue}
    const next={entries:[entry]};out.push(next);
    if(key){groups.push(next);byIdentity.set(key,groups)}
  }
  return out.map(g=>{
    const ordered=g.entries.slice().sort((a,b)=>sourcePriority(b.d)-sourcePriority(a.d));
    const [first,...rest]=ordered;
    return {...first,...(rest.length?{related:rest.map(e=>({id:e.d.id,landing_page:e.d.w||null,...(e.d.y?{covers_years:e.d.y,covers_years_basis:e.d.ym?"profiled_file":"publisher_metadata"}:{}),...(e.d.fy?{file_observed_years:e.d.fy}:{})}))}:{})};
  });
}
