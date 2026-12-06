// A profile is evidence about a particular read, with a specific parser.
export const PROFILE_VERSION="2";
// Independent from parser semantics: change when row or schema identity changes.
export const FINGERPRINT_VERSION="2";
export const fingerprintVersion=p=>String(p?.fingerprint_version??"1");
export const sameFingerprintVersion=(a,b)=>fingerprintVersion(a)===fingerprintVersion(b);
export const profileVersion=p=>String(p?.profile_version??"1");
export const currentProfile=p=>!!p&&profileVersion(p)===PROFILE_VERSION&&!p.error;
export const sameProfileVersion=(a,b)=>profileVersion(a)===profileVersion(b);
export const LEGACY_NOTE="Historical profile from before logical-record validation; row count, coverage and derived statistics have not been revalidated. Read the publisher file again for current analytical evidence.";
export function historicalCard(c){
  if(!c||c.validation?.status==="historical_unvalidated")return c;
  const f=c.file||{};
  return {...c,validation:{status:"historical_unvalidated",profile_version:profileVersion(f),required_version:PROFILE_VERSION,note:LEGACY_NOTE},
    file:{url:f.url,format:f.format,read:f.rows_exact?"historical whole-file read":"historical bounded read",bytes_read:f.bytes_read,total_bytes:f.total_bytes,
      historical_rows:f.rows,historical_rows_exact:!!f.rows_exact,rows_exact:false,...(f.sha256?{sha256:f.sha256}:{})},
    historical_profile:{reported_rows:f.rows,reported_whole_file:!!f.rows_exact,reported_period:c.coverage?.time??null,profiled_at:c.profiled_at},
    freshness:{status:"unknown",metadata_updated:c.freshness?.metadata_updated??null},
    coverage:{time:null,keys:[]},quality:{},schema:{},facts:[{text:LEGACY_NOTE,evidence:{historical_profile:true}}],disagreements:[],repairs:undefined,last_change_seen:undefined,columns:[]};
}
