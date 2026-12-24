// Licence interpretation shared by the harvest and the browser (single source of truth).
const clean=s=>String(s??"").replace(/\s+/g," ").trim();
/* ---------- licences ---------- */
// family: open | open-sharealike | non-commercial | no-derivatives | custom | unknown
export const LICENSE_RULES=[
  // "not specified" is a missing licence, not a custom one
  [/^(not specified|licen[cs]e not specified|licence non sp[ée]cifi[ée]e|licentie niet (gespecificeerd|vermeld)|unknown|onbekend|inconnue?)$/i,"","","unknown"],
  [/modellicentie[- ]gratis[- ]hergebruik/i,"flemish-free-reuse","Flemish free-reuse model licence v1.0","open"],
  // licence URLs and spelled-out names (ISO records and portals write them this way)
  [/creativecommons\.org\/publicdomain\/zero|creative ?commons[ -]*(cc)?[ -]*zero|\bcc ?zero\b/i,"cc0","CC0 (public domain)","open"],
  [/creativecommons\.org\/licenses\/by-nc-sa\b|creative ?commons attribution[- ]non-?commercial[- ]share ?alike/i,"cc-by-nc-sa","CC BY-NC-SA","non-commercial"],
  [/creativecommons\.org\/licenses\/by-nc-nd\b|creative ?commons attribution[- ]non-?commercial[- ]no ?deriv/i,"cc-by-nc-nd","CC BY-NC-ND","non-commercial"],
  [/creativecommons\.org\/licenses\/by-nc\b|creative ?commons attribution[- ]non-?commercial/i,"cc-by-nc","CC BY-NC","non-commercial"],
  [/creativecommons\.org\/licenses\/by-nd\b|creative ?commons attribution[- ]no ?deriv/i,"cc-by-nd","CC BY-ND","no-derivatives"],
  [/creativecommons\.org\/licenses\/by-sa\b|creative ?commons attribution[- ]share ?alike/i,"cc-by-sa","CC BY-SA","open-sharealike"],
  [/creativecommons\.org\/licenses\/by\b|creative ?commons attribution/i,"cc-by","CC BY","open"],
  [/open ?data ?commons attribution/i,"odc-by","ODC-BY","open"],
  [/ConditionsApplyingToAccessAndUse\/noConditionsApply|^no conditions apply/i,"no-conditions","No conditions apply (INSPIRE)","open"],
  [/conditions d.acc[eè]s et d.utilisation.*(service public de wallonie|\bspw\b)/i,"spw-conditions","SPW Wallonia conditions of use","custom"],
  // NGI's written terms (geo.be, Metawal: 94 records) allow internal use only
  [/commercial use of the data under any form is strictly forbidden|usage des donn[ée]es \u00e0 des fins commerciales[^.•]{0,60}formellement interdit|commercieel gebruik van de gegevens[^.•]{0,40}strikt verboden/i,"own-non-commercial","Publisher's own terms: no commercial use","non-commercial"],
  // a word taken from the end of a terms link, or a file name, is not a licence name
  [/^(?:https?:\/\/\S*\/)?(?:full|webservice|ondersteuning|data|data-policy|mentionsLegales|algemene-voorwaarden)\/?$|\.pdf$/i,"unnamed","Licence stated without a name (see source)","custom"],
  [/\.well-known\/genid\//i,"unnamed","Licence stated without a name (see source)","custom"],
  [/(^|[/_ -])CC[ _-]0\b|CC[_ -]?PDM|public ?domain ?mark/i,"cc0","CC0 (public domain)","open"],
  [/attribution\W+partage dans les m[êe]mes conditions/i,"cc-by-sa","CC BY-SA","open-sharealike"],
  [/creative ?commons non-?commercial|other \(non-?commercial\)/i,"cc-by-nc","CC BY-NC","non-commercial"],
  [/open government licen[cs]e|\(OGL\)/i,"ogl-3","Open Government Licence 3.0","open"],
  [/^(other \(open\)|other-open|open-data|open)$/i,"other-open","Open licence (unnamed)","open"],
  [/^(other \(attribution\)|attribution)$/i,"other-attribution","Attribution licence (unnamed)","open"],
  [/(^|[/_ -])CC[_ -]?BY[_ -]?NC[_ -]?SA/i,"cc-by-nc-sa","CC BY-NC-SA","non-commercial"],
  [/(^|[/_ -])CC[_ -]?BY[_ -]?NC[_ -]?ND/i,"cc-by-nc-nd","CC BY-NC-ND","non-commercial"],
  [/(^|[/_ -])CC[_ -]?BY[_ -]?NC/i,"cc-by-nc","CC BY-NC","non-commercial"],
  [/(^|[/_ -])CC[_ -]?BY[_ -]?ND/i,"cc-by-nd","CC BY-ND","no-derivatives"],
  [/(^|[/_ -])CC[_ -]?BY[_ -]?SA/i,"cc-by-sa","CC BY-SA","open-sharealike"],
  [/(^|[/_ -])CC[_ -]?BY/i,"cc-by","CC BY","open"],
  [/(^|[/_ -])CC0/i,"cc0","CC0 (public domain)","open"],
  [/ODC[_ -]?PDDL/i,"odc-pddl","ODC PDDL (public domain)","open"],
  [/ODC[_ -]?BY/i,"odc-by","ODC-BY","open"],
  // the EU licence list codes the Open Database License as ODC_BL
  [/ODC[_ -]?ODBL|odbl|\bODC_BL\b/i,"odbl","ODbL","open-sharealike"],
  [/OGL[_ -]?3|open-government-licen[cs]e/i,"ogl-3","Open Government Licence 3.0","open"],
  [/(^|[/_-])(MIT|APACHE_?2|BSD)/i,"permissive-software","Permissive software licence","open"],
  [/(^|[/_-])(A?GPL|LGPL)/i,"gpl","GPL-family software licence","open-sharealike"],
  // opendata.elia.be/pages/licence (read 2026-12-24): "the data provided are governed by CC BY 4.0"
  [/elia[- ]open[- ]data[- ]licen[cs]e/i,"elia-open-data","Elia open data licence (CC BY 4.0)","open"],
  // a publisher's written terms, read by hand (scripts/licence-reviewed.mjs) or stated per file (transportdata.be)
  [/^publisher's own terms: free reuse with source$/i,"own-free-reuse","Publisher's own terms: free reuse with source","open"],
  [/^publisher's own terms: use with source credit$/i,"own-source-credit","Publisher's own terms: use with source credit","custom"],
  [/^publisher's own terms: personal use only$/i,"own-personal","Publisher's own terms: personal use only","non-commercial"],
  [/^publisher's own terms: prior permission required$/i,"own-permission","Publisher's own terms: prior permission required","custom"],
  [/^publisher's own terms: agreement required$/i,"own-agreement","Publisher's own terms: agreement required","custom"],
  [/^publisher's own terms \(see source\)$/i,"own-terms","Publisher's own terms (see source)","custom"],
  // Reviewed official terms permit reproduction, redistribution, derivatives and commercial reuse,
  // with Fluvius attribution, last update date, lawful use and no implied endorsement.
  // Match the exact publisher-declared label or official licence URL, never the publisher alone.
  [/^(?:open data licen[cs]e\s*-\s*fluvius|fluvius open data licen[cs]e|licentie open data fluvius|https?:\/\/opendata\.fluvius\.be\/(?:p|pages)\/licentieopendatafluvius\/?(?:[?#].*)?)$/i,"fluvius-open-data","Fluvius open data licence","open"],
  [/licence-urbis-open-data|urbis/i,"urbis-open-data","Urbis open data licence","custom"],
  [/infocenter\.belgium\.be.*copyright/i,"belgian-federal-copyright","Belgian federal copyright notice","custom"],
  [/geoportail\.wallonie\.be|DataSPW|LicServicesSPW/i,"spw-conditions","SPW Wallonia conditions of use","custom"],
  [/custom-kuleuven/i,"kuleuven-custom","KU Leuven custom licence","custom"]
];
const decodeURIComponentSafe=s=>{try{return decodeURIComponent(s)}catch{return s}};
export function normalizeLicense(raw){
  const value=clean(raw);if(!value)return{id:"",label:"",family:"unknown",raw:""};
  // already a canonical label (records store the label once normalised): the same answer again
  for(const [,id,label,family] of LICENSE_RULES)if(label&&label.toLowerCase()===value.toLowerCase())return{id,label,family,raw:value};
  for(const [re,id,label,family] of LICENSE_RULES)if(re.test(value))return{id,label,family,raw:value};
  if(/^https?:\/\//i.test(value)){const segs=value.replace(/[?#].*$/,"").split("/").filter(Boolean).slice(1),tail=segs.filter(s=>!/^v?\d+([._-]\d+)*$/i.test(s)).pop()||value;/* ".../gebruiksrecht/v1.0" names the licence, not "v1.0" */return{id:"other",label:tail.length>60?tail.slice(0,57)+"…":decodeURIComponentSafe(tail),family:"custom",raw:value}}
  return{id:"other",label:value.length>60?value.slice(0,57)+"…":value,family:"custom",raw:value};
}
export const LICENSE_FAMILY_NOTE={
  open:"Reuse allowed, usually with attribution.",
  "open-sharealike":"Reuse allowed, derived work must keep the same licence.",
  "non-commercial":"Non-commercial reuse only, not an open licence.",
  "no-derivatives":"No modified versions allowed, not an open licence.",
  custom:"Publisher-specific terms, read them before reuse.",
  unknown:"No licence stated in the catalogue record."
};


/** Canonical licence texts, for structured data (schema.org wants a URL). Versions follow the EU vocabulary used by data.gov.be (CC 4.0). */
export const LICENSE_URLS={
  "elia-open-data":"https://opendata.elia.be/pages/licence/",
  "fluvius-open-data":"https://opendata.fluvius.be/p/licentieopendatafluvius/",
  "flemish-free-reuse":"https://data.vlaanderen.be/id/licentie/modellicentie-gratis-hergebruik/v1.0",
  "cc-by":"https://creativecommons.org/licenses/by/4.0/","cc0":"https://creativecommons.org/publicdomain/zero/1.0/","cc-by-sa":"https://creativecommons.org/licenses/by-sa/4.0/",
  "cc-by-nc":"https://creativecommons.org/licenses/by-nc/4.0/","cc-by-nc-sa":"https://creativecommons.org/licenses/by-nc-sa/4.0/","cc-by-nc-nd":"https://creativecommons.org/licenses/by-nc-nd/4.0/","cc-by-nd":"https://creativecommons.org/licenses/by-nd/4.0/",
  "odc-by":"https://opendatacommons.org/licenses/by/1-0/","odc-pddl":"https://opendatacommons.org/licenses/pddl/1-0/","odbl":"https://opendatacommons.org/licenses/odbl/1-0/","ogl-3":"https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
};
