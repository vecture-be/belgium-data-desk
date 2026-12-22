// The address check page. One request finds the place, then one per card, so a slow source never holds up the others.
export const CARDS=[
  {topic:"flood",title:"Flood maps",brussels:true,flanders:"The official flood maps used here cover Flanders and Brussels."},
  {topic:"zoning",title:"Zoning and permits",brussels:true,flanders:"The zoning plans used here cover Flanders and Brussels."},
  {topic:"heritage",title:"Protected heritage",brussels:true,flanders:"The heritage registers used here cover Flanders and Brussels."},
  {topic:"prices",title:"House prices in the municipality"},
  {topic:"air",title:"Air quality"},
  {topic:"trains",title:"Trains at the nearest station"},
  {topic:"water",title:"Rivers nearby",notWallonia:"The gauges used here cover Flanders and the Flemish waterways. Wallonia publishes its own at hydrometrie.wallonie.be."},
  {topic:"soil",title:"Soil and geology",flanders:"The soil and geology data used here covers Flanders."}
];
export const FIRST=3;
/** Why a card has no answer for this region, or null when it can be asked. */
export function unavailable(card,region){
  const r=String(region||"");
  if(card.flanders&&r&&!/vlaams|flemish/i.test(r)&&!(card.brussels&&/bruss|brux/i.test(r)))return card.flanders;
  if(card.notWallonia&&/waals|wallon/i.test(r))return card.notWallonia;
  return null;
}
/** Plain text of the report, with sources, for an e-mail or a file. */
export function reportText(title,rows,day){
  return title+"\nChecked on "+day+" at https://data.vecture.be/address/\n"+rows.map(({name,data})=>"\n"+name+"\n"+(data.facts?data.facts.map(f=>"- "+f).join("\n")+(data.complete?"":"\n- Some sources did not answer in full.")+(data.source?.citation?"\nSource: "+data.source.citation:""):"- "+(data.error||data.off))).join("\n")+"\n";
}

if(typeof document!=="undefined"){
  const $=id=>document.getElementById(id),form=$("acForm"),input=$("acInput"),status=$("acStatus"),place=$("acPlace"),cards=$("acCards"),go=form.querySelector("div button");
  const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
  const list=facts=>{const ul=el("ul");for(const f of facts)ul.append(el("li",f));return ul};
  let run=0;
  const ask=async body=>{
    try{
      const r=await fetch("/api/address",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(45000)});
      return await r.json();
    }catch{return{error:"No answer. Check your connection and try again."}}
  };
  function fill(box,card,data,retry){
    box.className="ac-card";box.replaceChildren();
    const h=el("h3",card.title);box.append(h);
    if(data.off){box.classList.add("off");box.append(el("p",data.off));return}
    if(data.error){box.append(el("p",data.error));const b=el("button","Try again","retry");b.type="button";b.onclick=retry;box.append(b);return}
    if(!data.complete)h.append(el("small","Partly available"));
    box.append(list(data.facts.slice(0,FIRST)));
    const rest=data.facts.slice(FIRST);if(data.note)rest.push(data.note);
    if(rest.length){const d=el("details");d.append(el("summary","Show "+rest.length+" more"),list(rest));box.append(d)}
    const s=data.source||{},p=el("p",null,"src");
    if(s.name){p.append("Source: ");if(s.url){const a=el("a",s.name);a.href=s.url;a.rel="noopener";p.append(a)}else p.append(s.name);if(s.licence)p.append(". Licence: "+s.licence)}
    if(p.childNodes.length)box.append(p);
  }
  async function check(address){
    const me=++run,rows=[];
    go.disabled=true;cards.replaceChildren();place.hidden=true;status.className="ac-status";status.textContent="Finding the address…";
    const at=await ask({topic:"place",address});if(me!==run)return;
    if(at.error){go.disabled=false;status.textContent=at.error;status.classList.add("bad");return}
    history.replaceState(null,"","#"+encodeURIComponent(address));   // the part after # stays in the browser
    const p=at.place||{},l=at.location,title=l.matched_address||address;
    const intro=el("div");intro.append(el("h2",title));
    const line=[p.municipality,p.province,p.population?p.population.toLocaleString("en-GB")+" inhabitants":null,p.income_per_inhabitant_eur?"average income € "+p.income_per_inhabitant_eur.toLocaleString("en-GB")+" per inhabitant ("+p.income_year+")":null].filter(Boolean).join(" · ");
    if(line)intro.append(el("p",line));
    if(l.precision&&l.precision!=="building")intro.append(el("p","No exact building was found, so these answers are for a point in the "+l.precision+"."));
    const copy=el("button","Copy report");copy.type="button";
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(reportText(title,rows.filter(Boolean),new Date().toISOString().slice(0,10)));copy.textContent="Copied"}catch{copy.textContent="Copying is blocked here"}setTimeout(()=>{copy.textContent="Copy report"},2500)};
    place.replaceChildren(intro,copy);place.hidden=false;
    let left=0;const progress=()=>{status.textContent=left?"Asking the official sources… "+left+" to go":"All sources have been asked."};
    const jobs=CARDS.map((card,i)=>{
      const box=el("article",null,"ac-card wait");box.append(el("h3",card.title),el("p","Asking…"));cards.append(box);
      const off=unavailable(card,p.region)||(card.topic==="prices"&&!p.nis_code?"The municipality could not be established.":null);
      if(off){rows[i]={name:card.title,data:{off}};fill(box,card,{off});return null}
      const load=async()=>{
        left++;progress();box.className="ac-card wait";box.replaceChildren(el("h3",card.title),el("p","Asking…"));
        const data=await ask({topic:card.topic,address,nis_code:p.nis_code});if(me!==run)return;
        rows[i]={name:card.title,data};fill(box,card,data,load);left--;progress();
      };
      return load();
    });
    await Promise.all(jobs);if(me===run)go.disabled=false;
  }
  form.addEventListener("submit",e=>{e.preventDefault();const a=input.value.trim();if(a)check(a)});
  form.addEventListener("click",e=>{const x=e.target.dataset?.example;if(x){input.value=x;check(x)}});
  let start="";try{start=decodeURIComponent(location.hash.slice(1)).slice(0,200)}catch{}
  if(start){input.value=start;check(start)}
}
