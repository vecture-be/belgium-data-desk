// Records whose own columns contradict their title. Shared by the index builder, the server and the website; each entry rests on values compared by hand and
// stops applying once the publisher's columns no longer say the wrong thing.
const RULES={
  // 2026-12-22: all figures for Wallonia equal those of the unemployment dataset 213500 (15.4 % for ages 15-64)
  "harvest:open-data-wallonie-bruxelles:235301":{columns:/^taux_de_chomage/,none:/^taux_d_?emploi/,
    warning:"Titled as employment rates, but its columns are named unemployment rates (taux de chômage) and its figures equal those of the publisher's unemployment dataset 213500. Do not use it as an employment rate."}
};
/** The warning for a record whose columns contradict its title, or null. Without known columns nothing is claimed. */
export function contentMismatch(id,columns){
  const r=Object.hasOwn(RULES,String(id))?RULES[id]:null,names=(columns||[]).map(c=>String(c?.name??c??"").toLowerCase());
  return r&&names.some(n=>r.columns.test(n))&&!names.some(n=>r.none.test(n))?r.warning:null;
}
