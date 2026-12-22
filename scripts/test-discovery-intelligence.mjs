import assert from "node:assert/strict";
import { expandSearchHay, familyKey, inferIdentifierHints, inferDatasetBrief, joinHint } from "../public/dataset-discovery-intelligence-v1.mjs";

const a={title:"Population by municipality 2024 CSV",description:"Annual population by NIS code",grain:"municipality × year",space:"Belgium",schema:[["nis_code","string","NIS code"],["year","integer","year"],["population","integer","population"]]};
const b={title:"Population by municipality 2025",description:"Population per gemeente using REFNIS",grain:"municipality × year",space:"Belgium",schema:[["cd_refnis","string","REFNIS"],["year","integer","year"]]};
assert.equal(familyKey(a,"Statbel"),familyKey(b,"Statbel"));
assert.match(expandSearchHay("municipality population"),/gemeente/);
assert.ok(inferIdentifierHints(a).some(x=>x.id==="nis-municipality"));
assert.ok(inferDatasetBrief(a).grain.includes("municipality"));
const plan=joinHint(a,b);
assert.equal(plan.kind,"identifier");
assert.ok(plan.shared.some(x=>x.id==="nis-municipality"));

const c={title:"Belgian companies",description:"KBO enterprise number and NACE activity",schema:[["enterprise_number","string",""],["nace","string",""]]};
const ids=inferIdentifierHints(c).map(x=>x.id);
assert.ok(ids.includes("enterprise-number"));
assert.ok(ids.includes("nace-bel"));

const current=new Date().getUTCFullYear();
const brief=period=>inferDatasetBrief({title:"Employment indicator",period});
const start=brief({start:"2011-01-01",end:null});
assert.equal(start.time,"Start: 2011 (end unknown)");
assert.match(start.limitations,/end of coverage is not declared/);
assert.doesNotMatch(start.useFor,/time trends/);
const end=brief({start:null,end:"2019-12-31"});
assert.equal(end.time,"End: 2019 (start unknown)");
assert.match(end.limitations,/start of coverage is not declared/);
const ongoing=brief({start:"2011-01-01",end:null,ongoing:true});
assert.equal(ongoing.time,"2011–"+current);
assert.match(ongoing.limitations,/actual observation coverage not verified/);
assert.equal(brief({start:"2011-01-01",end:"2019-12-31"}).time,"2011–2019");
for(const period of [{start:"2011-01-01",end:"9999-12-31"},{start:"2011-01-01",end:null,plannedEnd:"9999-12-31"}]){
  const b=brief(period);assert.equal(b.time,"Start: 2011 (end unknown)");assert.match(b.limitations,/validity date/);assert.doesNotMatch(b.useFor,/time trends/);
}
assert.equal(brief({start:"2025-01-01",end:"2019-12-31"}).time,"not clearly stated");
assert.equal(brief({start:(current+5)+"-01-01",end:null}).time,"not clearly stated");
assert.equal(inferDatasetBrief({title:"Census 2011",period:{start:"2011-01-01",end:null}}).time,"Start: 2011 (end unknown)");
console.log("discovery intelligence tests passed");
// the quick word test gives the same answer as writing the synonyms into the text
{const {hayHasTerm}=await import("../public/dataset-discovery-intelligence-v1.mjs"),texts=["", "bevolking per gemeente 2024","kadaster perceel","numero d'entreprise bce","elektriciteit en klimaat","route des vins","crop map","postnummer","nothing here"],words=["population","gemeente","municipal","energy","company","number","d'entreprise","street","rue","cultu","postal","code","2024","zzz","e","kbo","parcel"];
 for(const t of texts)for(const w of words)assert.equal(hayHasTerm(t,w),expandSearchHay(t).includes(w),t+" / "+w)}
