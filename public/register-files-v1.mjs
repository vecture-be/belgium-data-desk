// The FAIR portal of healthdata.be lists health registers. For most, the public files are the register's paperwork: who may use it, the legal basis,
// privacy approvals and the list of variables. The patient data itself is not open. The file names say which paper it is.
const ROLES=[
  ["list_of_variables",/^(?:datadictionary_|hd_dcd|dd_)/i],
  ["who_may_use_the_data",/^datauser_/i],
  ["legal_basis",/^legal_/i],
  ["privacy_approval",/^(?:scra_|report_scra|addendum_scra)/i],
  ["organisations_involved",/^stakeholders_/i]
];
/** What a public file of a health register is, or null when it is anything else. */
export function registerFileRole(url){
  let u;try{u=new URL(url)}catch{return null}
  if(u.hostname!=="hddc.blob.core.windows.net"||!u.pathname.startsWith("/hdfair/"))return null;
  const name=u.pathname.split("/").pop();return ROLES.find(([,re])=>re.test(name))?.[0]||null;
}
/** The roles when every file of a record is such paperwork, else null. */
export function registerPaperwork(urls){
  if(!urls?.length)return null;
  const roles=urls.map(registerFileRole);return roles.every(Boolean)?[...new Set(roles)]:null;
}
export const REGISTER_NOTE="The open files only describe this health register (who may use it, its legal basis, privacy approvals or its list of variables). The health data itself is not in them; access goes through the publisher.";
