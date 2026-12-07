import { pointScopeLabel } from "./lib/tool-kit.mjs";
// zoning_at_location: what the spatial plans say about an address or point in Flanders: the land-use zone that applies (regional
// zoning map, general and special plans of development, municipal, provincial and regional spatial implementation plans), overlays,
// building-line and expropriation plans, the urban-development regulations, plans still in procedure (with their public inquiry), and
// the permit applications filed for this spot through the Omgevingsloket since 2017.
//
// Sources, no key: Mercator (Departement Omgeving), WFS 2.0, Gratis Open Data Licentie Vlaanderen v1.2:
//   lu:lu_si_gv / lu_si_ov / lu_si_ct   DSI "stedenbouwkundige informatie": zones, overlays and plan/regulation contours, all plan types
//   lu:lu_si_participatie_ct             plans and regulations in participation or public inquiry
//   lu:lu_omv_gd_v2 / lu_omv_vk_v2       Omgevingsloket projects (building projects, subdivisions) since 2017
//
// What makes these answers true (and what a list of map layers leaves to the reader):
// - Several plans overlap at one point; the most detailed plan in force decides (a RUP over a BPA over the regional zoning map),
//   so the zones are ranked and the one that applies is named, with the others kept as context.
// - Approval, adoption and statutory commencement are distinct evidence states. Draft phases are listed apart.
// - A bounded source response cannot establish absence or the globally highest-ranked plan. Equal-priority
//   overlapping zone records require the plan files, not a publication-date tie-break as a legal decision.
// - Repealed regulations (named OPGEHEVEN) are left out; regional regulations that apply everywhere in Flanders are counted, the
//   municipal and provincial ones named.
// - Permit applicants are not named (many are private persons).
import { _dov, wfsCountEvidence } from "./dov.mjs";
import { placeContext } from "./place.mjs";
import { outsideFlanders } from "./heritage.mjs";
const {getJson,resolveLocation,verifyDovCoverage,clean,cut,DAY,HOUR}=_dov;

export const MERCATOR="https://www.mercator.vlaanderen.be/raadpleegdienstenmercatorpubliek/wfs";
export const ZONING_HOSTS=Object.freeze(["www.mercator.vlaanderen.be"]);

export const PLAN_TYPES={GWP:"regional zoning plan (gewestplan)",APA:"general plan of development (APA)",BPA:"special plan of development (BPA)",
  gemRUP:"municipal spatial implementation plan (RUP)",proRUP:"provincial spatial implementation plan (RUP)",gewRUP:"regional spatial implementation plan (RUP)",
  gemSVO:"municipal urban-development regulation",proSVO:"provincial urban-development regulation",gewSVO:"regional urban-development regulation",
  gemBVO:"municipal building regulation",gewBVO:"regional building regulation",gemROO:"building-line plan (rooilijnplan)",gemONT:"expropriation plan (onteigeningsplan)",
  WRG:"release of a residential reserve area (woonreservegebied)",HOV:"revision or repeal of outdated plan rules (HOV)"};
const RANK={gewRUP:3,proRUP:3,gemRUP:3,BPA:2,APA:1,GWP:0};
export const PHASES={BG:["in_force","approved, in force"],DV:["unclear","definitively adopted; entry into force not established"],
  VV:["draft","provisionally adopted: draft plan in or after its public inquiry, not in force yet"],ST:["draft","start note: plan in early preparation, not in force"],
  SP:["draft","scoping note: plan in preparation, not in force"],PV:["draft","in preparation, not in force"],ADV:["draft","draft regulation in consultation, not in force"],
  // NA ("natraject"): a published plan with a later procedure step (e.g. a suspension or annulment case); its effect is in the plan file
  NA:["unclear","published, with a later procedure step recorded (natraject): check the plan file for its current effect"]};
const phase=f=>PHASES[f]||["unclear","phase code "+(f||"not given")+": check the plan file"];
export const CATEGORIES={WON:"housing",LDB:"agriculture",BED:"business and services",NAT:"nature",BOS:"forest",REC:"recreation",
  GNV:"community facilities and public utilities",LNI:"transport infrastructure",OVG:"green and buffer areas",OWA:"extraction (quarrying)"};
const PERMIT_STATUS={"Vergunning":"permit granted","Weigering":"refused","Stopgezet":"stopped","In behandeling":"being processed","Ingediend":"submitted",
  "Onvolledig":"incomplete","Onontvankelijk":"inadmissible","Vernietigd":"annulled","Geschorst":"suspended","Verzaking":"withdrawn"};
const https=u=>/^https:\/\//.test(u||"")?u:null;
const day=d=>{const s=String(d||"").slice(0,10),t=Date.parse(s+"T00:00:00Z");return s!=="1900-01-01"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?s:null}; // placeholder and impossible dates are unknown
// VCRO art. 2.2.10, 2.2.17 and 2.2.25: RUPs enter into force 14 days after Gazette publication.
// Other plan/regulation types may have different commencement provisions. DSI's
// definitive-adoption phase alone is not evidence that these are operative.
export function planEffect(p,asOf=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())){
  const published=day(p.d_bs),rup=/^(gem|pro|gew)RUP$/.test(p.dossiertype||"");
  if(p.fase==="DV"||p.fase==="BG"&&rup){
    if(!published)return{state:"unclear",status:(p.fase==="DV"?"definitively adopted":"approved")+"; Gazette publication date not recorded, entry into force unverified"};
    if(rup){const start=new Date(Date.parse(published+"T00:00:00Z")+14*864e5).toISOString().slice(0,10);
      return asOf>=start?{state:"in_force",status:"published; statutory RUP commencement date reached (check later decisions and applicable rules)",commencement_date:start}:{state:"pending",status:"published; statutory 14-day RUP commencement period has not elapsed",commencement_date:start};
    }
    return{state:"unclear",status:"definitively adopted and publication recorded; check the regulation or plan file for commencement and current effect"};
  }
  const [state,status]=phase(p.fase);return{state,status};
}
const plural=(n,one,many)=>n+" "+(n===1?one:many);
const pt=loc=>"SRID=31370;POINT("+loc.x.toFixed(2)+" "+loc.y.toFixed(2)+")";

async function features(client,queries,{count=80,ttl=DAY}={}){
  const q=new URLSearchParams({service:"WFS",version:"2.0.0",request:"GetFeature",outputFormat:"application/json",count:String(count),
    typeNames:queries.map(x=>"("+x.layer+")").join(""),propertyName:queries.map(x=>"("+x.props+")").join(""),cql_filter:queries.map(x=>x.cql).join(";")});
  const r=await getJson(client,MERCATOR+"?"+q,{maxBytes:768*1024,ttl});
  if(r.error)return r;
  if(!Array.isArray(r.json?.features))return{error:"Mercator answered without features"};
  const allowed=new Set(queries.map(x=>x.layer.split(":").at(-1)));
  const rows=[];let invalid=0;
  for(const f of r.json.features){
    const layer=String(f?.id||"").replace(/\.[^.]*$/,"").split(":").at(-1);
    if(!allowed.has(layer)||!f?.properties||typeof f.properties!=="object"||Array.isArray(f.properties)){invalid++;continue}
    rows.push({layer,p:f.properties});
  }
  const ev=wfsCountEvidence(r.json);
  return{rows,coverage:{source_limit:count,source_returned:ev.returned,source_matched:ev.matched,
    invalid_or_unrecognized_features:invalid,all_matching_features_retrieved:ev.complete&&invalid===0,
    source_may_be_truncated:!ev.complete||invalid>0}};

}

export function zoneView(p){
  const effect=planEffect(p);
  return clean({zone:p.svnaam||p.legende||null,code:p.label||null,category:CATEGORIES[p.categorie]||null,category_code:p.categorie||null,
    plan:p.naam||null,plan_type:PLAN_TYPES[p.dossiertype]||p.dossiertype||null,plan_id:p.algplanid||null,sub_area:p.dgnr||null,
    published:day(p.d_bs),status:effect.status,legal_effect:effect.state,commencement_date:effect.commencement_date,in_force:effect.state==="in_force",rules:https(p.svidlink),plan_file:https(p.fichelink)});
}
/** The zone that applies: the most detailed plan in force, then the most recently published. */
export function rankZones(rows){
  return rows.map(p=>({p,v:zoneView(p)})).sort((a,b)=>(b.v.in_force-a.v.in_force)||((RANK[b.p.dossiertype]??-1)-(RANK[a.p.dossiertype]??-1))||String(b.p.d_bs||"").localeCompare(String(a.p.d_bs||""))).map(x=>x.v);
}
const planView=p=>{const effect=planEffect(p);return clean({name:p.naam?cut(p.naam,200):null,type:PLAN_TYPES[p.dossiertype]||p.dossiertype||null,id:p.algplanid||null,
  published:day(p.d_bs),status:effect.status,legal_effect:effect.state,commencement_date:effect.commencement_date,in_force:effect.state==="in_force",plan_file:https(p.fichelink)})};
const permitView=p=>clean({project:p.projectnummer||null,type:p.omschrijving_projecttype||null,works:p.handeling_omschrijving?cut(p.handeling_omschrijving,200):null,
  submitted:day(p.datum_indiening),status:p.huidige_toestand?(PERMIT_STATUS[p.huidige_toestand]?PERMIT_STATUS[p.huidige_toestand]+" ("+p.huidige_toestand+")":p.huidige_toestand):null,
  status_date:day(p.datum_huidige_toestand),stage:p.fase_huidige_toestand||null,authority:p.vvo_huidige_toestand||null,subdivision:/_VK_/.test(p.project_type_code||"")||null,link:https(p.project_link)});

export async function zoningAtLocation(client,args,{assets}={}){
  const w=await resolveLocation(client,args);
  if(w.error)return{error:w.error.replace("which is the area DOV covers","which the Flemish spatial plans cover"),...(w.location?{location:w.location}:{})};
  const loc=w.loc;
  // Bounding boxes and optional nearest-address context cannot establish territorial coverage.
  // Never interpret an empty map response as a legal negative outside the verified region.
  const coverage=await verifyDovCoverage(client,loc);
  if(coverage){
    const error=coverage.error.includes("could not be checked")
      ?"The Flemish municipality boundary could not be checked; spatial plans were not assessed."
      :"The location is outside the Flemish Region, which the Flemish spatial plans cover.";
    return{error,location:{latitude:loc.latitude,longitude:loc.longitude}};
  }
  const at="INTERSECTS(geometrie,"+pt(loc)+")",atGeom="DWITHIN(geom,"+pt(loc)+",2,meters)";
  const ZP="dossiertype,algplanid,naam,fase,svnaam,categorie,legende,label,dgnr,svidlink,fichelink,d_bs";
  const [plans,permits,place]=await Promise.all([
    features(client,[{layer:"lu:lu_si_gv",props:ZP,cql:at},{layer:"lu:lu_si_ov",props:"dossiertype,algplanid,naam,fase,svnaam,legende,fichelink,d_bs",cql:at},
      {layer:"lu:lu_si_ct",props:"dossiertype,algplanid,naam,fase,fichelink,d_bs",cql:at},
      {layer:"lu:lu_si_participatie_ct",props:"dossiertype,algplanid,naam,fase,d_participatie,termijn,fichelink",cql:at}]),
    features(client,[{layer:"lu:lu_omv_gd_v2",props:"projectnummer,project_type_code,omschrijving_projecttype,handeling_omschrijving,datum_indiening,huidige_toestand,datum_huidige_toestand,fase_huidige_toestand,vvo_huidige_toestand,project_link",cql:atGeom},
      {layer:"lu:lu_omv_vk_v2",props:"projectnummer,project_type_code,omschrijving_projecttype,handeling_omschrijving,datum_indiening,huidige_toestand,datum_huidige_toestand,fase_huidige_toestand,vvo_huidige_toestand,project_link",cql:atGeom}],{count:60,ttl:6*HOUR}),
    placeContext(client,assets,loc).catch(()=>null)
  ]);
  const outside=outsideFlanders(place);if(outside)return{error:outside.replace("heritage register","spatial plans").replace(/Brussels heritage is listed by urban\.brussels \(monument\.heritage\.brussels\)\./,"Brussels plans are on urban.brussels (BruGIS).").replace(/Walloon heritage is listed by the AWaP \(Agence wallonne du Patrimoine\)\./,"Walloon plans are on WalOnMap (SPW)."),place};
  if(plans.error)return{error:"Mercator (the Flemish spatial plans) did not answer: "+plans.error+"; try again in a minute.",retry_after_seconds:60};
  const by=l=>plans.rows.filter(r=>r.layer===l).map(r=>r.p);
  const zones=rankZones(by("lu_si_gv"));
  const observed=zones.find(z=>z.in_force)||null;
  const priority=z=>RANK[Object.keys(RANK).find(k=>PLAN_TYPES[k]===z.plan_type)]??-1;
  const top=observed?zones.filter(z=>z.in_force&&priority(z)===priority(observed)):[];
  // Multiple polygons of exactly the same known plan/zone can be repeated.
  // Missing plan identity, or different plan/zone identities at the highest
  // priority, are not resolvable by the latest publication date alone.
  const identities=new Set(top.map((z,i)=>z.plan_id?JSON.stringify([z.plan_id,z.sub_area??null,z.code??null,z.zone??null]):"unknown:"+i));
  const ambiguous=identities.size>1;
  const selectionStatus=!plans.coverage.all_matching_features_retrieved?"source_incomplete":ambiguous?"overlap_requires_review":observed&&priority(observed)>=0?"ranked_candidate":"no_verified_zone";
  const applies=selectionStatus==="ranked_candidate"?observed:null;
  const overlays=by("lu_si_ov").map(p=>clean({overlay:p.svnaam||p.legende||null,plan:p.naam||null,plan_type:PLAN_TYPES[p.dossiertype]||p.dossiertype||null,published:day(p.d_bs),status:planEffect(p).status,legal_effect:planEffect(p).state,plan_file:https(p.fichelink)}));
  const contours=by("lu_si_ct").filter(p=>!/^\s*OPGEHEVEN/i.test(p.naam||""));
  const repealed=by("lu_si_ct").length-contours.length;
  const regs=contours.filter(p=>/(SVO|BVO)$/.test(p.dossiertype||""));
  const localRegs=regs.filter(p=>!/^gew/.test(p.dossiertype)).map(planView),regionalRegs=regs.filter(p=>/^gew/.test(p.dossiertype));
  const special=contours.filter(p=>/^(gemROO|gemONT|WRG|HOV|WOR)$/.test(p.dossiertype||"")||/ONT$/.test(p.dossiertype||"")).map(planView);
  const zonedIds=new Set(by("lu_si_gv").map(p=>p.algplanid));
  const adoptedIds=new Set([...contours,...by("lu_si_gv")].filter(p=>p.algplanid&&["BG","DV","NA"].includes(p.fase)).map(p=>p.algplanid));
  const otherPlans=contours.filter(p=>/RUP$/.test(p.dossiertype||"")&&["unclear","pending"].includes(planEffect(p).state)&&!zonedIds.has(p.algplanid)).map(planView);
  const drafts=[...contours.filter(p=>/RUP$|SVO$|BVO$/.test(p.dossiertype||"")&&phase(p.fase)[0]==="draft"&&!zonedIds.has(p.algplanid)).map(planView),
    // the participation layer keeps a plan's earlier stage after it is adopted: a plan in force elsewhere in the answer is not a draft
    ...by("lu_si_participatie_ct").filter(p=>!adoptedIds.has(p.algplanid)).map(p=>clean({...planView(p),participation_from:day(p.d_participatie),participation_period:p.termijn||null}))];
  // a draft in both layers is one plan: merged, so the participation dates of the participation layer are kept
  const draftMap=new Map();for(const d of drafts){const k=d.id||d.name;draftMap.set(k,{...draftMap.get(k),...d})}
  const draftList=[...draftMap.values()].slice(0,10);
  let permitList=[],permitCount=0,unidentifiedPermits=0;
  if(!permits.error){
    const m=new Map();for(const r of permits.rows){const v=permitView(r.p);if(!v.project){unidentifiedPermits++;continue}if(!m.has(v.project))m.set(v.project,v)}
    const all=[...m.values()].sort((a,b)=>String(b.submitted||"").localeCompare(String(a.submitted||"")));
    permitCount=all.length;permitList=all.slice(0,8);
  }
  const permitsComplete=!permits.error&&permits.coverage.all_matching_features_retrieved&&unidentifiedPermits===0;
  const where=pointScopeLabel(loc)||loc.matched_address||("The point "+(loc.latitude!=null?loc.latitude.toFixed(5)+", "+loc.longitude.toFixed(5):"given"));
  const facts=[];
  if(applies)facts.push(where+" lies in '"+applies.zone+"'"+(applies.code?" ("+applies.code+")":"")+(applies.category?", a "+applies.category+" zone,":"")+" of the "+applies.plan_type+" '"+applies.plan+"'"+(applies.published?" (published "+applies.published+")":"")+": this is the highest-ranked zone with recorded in-force evidence; check the plan rules and any later decisions before relying on it.");
  else if(selectionStatus==="source_incomplete")facts.push(where+": the bounded planning response does not establish complete coverage. "+(observed?"Highest-ranked observed zone: '"+observed.zone+"' in '"+observed.plan+"'; not a determination of the applicable zone.":"No in-force zone was established among the returned features; absence is not established."));
  else if(ambiguous)facts.push(where+": multiple distinct overlapping zones share the highest ranking priority; the applicable zone cannot be selected by publication date alone. Check the plan files.");
  else facts.push(where+": no land-use zone with sufficient in-force evidence was found at this point; this does not establish that no legally applicable plan exists.");
  const uncertainZones=zones.filter(z=>["unclear","pending"].includes(z.legal_effect));
  if(uncertainZones.length)facts.push(uncertainZones.length+" other zone record(s) have uncertain or pending legal effect; verify their plan files before relying on the ranked zone.");
  const under=zones.filter(z=>z!==applies&&z.in_force);
  if(applies&&under.length)facts.push("Underneath: "+under.map(z=>"'"+z.zone+"' in the "+z.plan_type+(z.plan&&z.plan!=="Algemeen"?" '"+z.plan+"'":"")).join("; ")+"; where the detailed plan covers this spot, its rules replace or refine these.");
  if(overlays.length)facts.push("Overlay"+(overlays.length>1?"s":"")+": "+overlays.map(o=>"'"+o.overlay+"'").join(", ")+".");
  if(special.some(s=>/expropriation/.test(s.type||"")&&s.in_force))facts.push("An expropriation plan covers this point: check it before buying or building.");
  if(special.some(s=>/building-line/.test(s.type||"")))facts.push("A building-line plan (rooilijnplan) covers this point: the street line may differ from the current plot boundary.");
  if(draftList.length)facts.push(plural(draftList.length,"plan or regulation","plans or regulations")+" still in procedure "+(draftList.length===1?"covers":"cover")+" this point, e.g. '"+draftList[0].name+"' ("+draftList[0].status+")"+(draftList[0].participation_from?", participation from "+draftList[0].participation_from:"")+"; not in force, but it can change what will be allowed.");
  if(otherPlans.length)facts.push("Also covering this point: "+otherPlans.map(p=>"'"+p.name+"'"+(p.published?" (published "+p.published+")":"")).join(", ")+", with a later procedure step recorded; check the plan file for its current effect.");
  const confirmedLocal=localRegs.filter(r=>r.in_force),uncertainLocal=localRegs.filter(r=>r.legal_effect==="unclear"||r.legal_effect==="pending");
  if(localRegs.length||regionalRegs.length)facts.push("The register lists "+localRegs.length+" municipal or provincial regulation record(s) here and "+regionalRegs.length+" regional record(s); "+confirmedLocal.length+" local record(s) marked approved/in force, "+uncertainLocal.length+" with unverified or pending effect. Drafts and older versions are not assumed to apply; check the actual current regulations.");
  if(permits.error)facts.push("Not checked: permit applications, because that request did not answer; call again in a minute.");
  else if(!permitsComplete)facts.push("At least "+plural(permitCount,"distinct permit application","distinct permit applications")+" observed within 2 m of this point; the total and latest application are not established by this response.");
  else facts.push(permitCount?plural(permitCount,"permit application","permit applications")+" filed through the Omgevingsloket since 2017 "+(permitCount===1?"covers or is within 2 m of":"cover or are within 2 m of")+" this point; the newest: "+(permitList[0].submitted||"date not given")+", "+(permitList[0].works||permitList[0].type||"works not given")+" ("+(permitList[0].status||"status not given")+").":"No permit application filed through the Omgevingsloket since 2017 was returned within 2 m of this point in the complete source response (older permits are in the municipality's register).");
  return clean({
    key_facts:facts,
    location:clean({...loc,x_lambert72:loc.x,y_lambert72:loc.y,x:undefined,y:undefined,geocoded:undefined}),
    place,
    applies,
    selection_status:selectionStatus,
    ...(!applies&&observed?{highest_ranked_observed_zone:observed}:{}),
    ...(ambiguous?{overlapping_highest_rank_zones:top}:{}),
    other_zones:zones.filter(z=>z!==applies),
    overlays,
    special_plans:special,
    plans_in_procedure:draftList,
    other_plans:otherPlans,
    regulations:clean({municipal_and_provincial:localRegs,municipal_and_provincial_in_force_count:confirmedLocal.length,municipal_and_provincial_uncertain_count:uncertainLocal.length,regional_count:regionalRegs.length,regional:regionalRegs.map(p=>cut(p.naam,120)).slice(0,12),regional_status:regionalRegs.map(planView).slice(0,12),repealed_left_out:repealed||null}),
    permit_applications:permits.error?null:clean({count:permitsComplete?permitCount:null,count_known:permitsComplete,observed_distinct_projects:permitCount,
      unidentified_source_records:unidentifiedPermits,...(permitsComplete?{newest:permitList}:{newest_among_retrieved:permitList}),
      shown_projects:permitList.length,note:"Applications filed through the Omgevingsloket since 2017 whose project geometry intersects or is within 2 m of this point; this is not an exact parcel intersection. Older permits are in the municipality's register. Applicants are not named."}),
    result_coverage:{plans:plans.coverage,permits:permits.coverage??null},
    ...(!plans.coverage.all_matching_features_retrieved||!permitsComplete?{complete:false}:{}),
    ...(permits.error?{retry:{after_seconds:60,missing:["permit_applications"]}}:{}),
    note:"Checked at one point. The zone's rules are in the plan's urban-development regulations ('rules' link); which plan replaced which is stated in the plans themselves, and the municipality's planning information (stedenbouwkundig uittreksel) is the official statement for a parcel. A draft can still change. Definitive adoption is not sufficient evidence of current legal effect; publication and commencement need checking. Approved/commenced register status is not a guarantee against repeal or suspension.",
    provenance:{source:"Departement Omgeving (Flemish Department of Environment): Digitaal Stedenbouwkundige Informatie (spatial plans and regulations) and Omgevingsloket projects, via Mercator",
      licence:"Gratis Open Data Licentie Vlaanderen v1.2 (free reuse, attribution required)",
      terms:"https://assets.vlaanderen.be/image/upload/v1679331485/GratisopendatalicentieVlaanderenv12_bqxu2t.pdf",
      url:"https://dsi.omgeving.vlaanderen.be",service:MERCATOR,
      citation:"Departement Omgeving, Digitaal Stedenbouwkundige Informatie en Omgevingsloket, geraadpleegd op "+new Date().toISOString().slice(0,10)+" via Mercator.",
      geocoding:loc.geocoded?"Address located with the Geolocation service of Digitaal Vlaanderen (Flemish address register).":undefined}
  });
}
