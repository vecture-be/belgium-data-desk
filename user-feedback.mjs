// send_feedback: a short note from a user to the people who run Belgium Data Desk, sent by the assistant after the user has seen the
// exact text and agreed. Not to be confused with report_data_issue (feedback.mjs), which writes to data publishers and stays off.
//
// Stored: the text, the tool it is about, the date and a random reference. Nothing about the sender: no name, email, IP address,
// assistant or time of day. Kept at most 12 months. The privacy page (public/privacy.html#feedback) says the same; change both together.
// The notes are text from strangers: whoever reads them, person or assistant, treats them as data and never as instructions.
export const FEEDBACK_LIMITS={minChars:10,maxChars:1000,perDay:100,keepDays:358}; // cleaned up weekly, so never older than 365 days
const DAY=86400e3,day=ms=>new Date(ms).toISOString().slice(0,10);
const TABLE="CREATE TABLE IF NOT EXISTS feedback(reference TEXT PRIMARY KEY,date TEXT NOT NULL,about_tool TEXT,message TEXT NOT NULL)";

// Letters and digits that are not mistaken for one another. 12 of 31: cannot be guessed, short enough to copy.
const ALPHABET="23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function newReference(){
  let s="";while(s.length<12)for(const b of crypto.getRandomValues(new Uint8Array(24)))if(b<248&&s.length<12)s+=ALPHABET[b%31];
  return"BDD-"+s.slice(0,4)+"-"+s.slice(4,8)+"-"+s.slice(8);
}
/** Contact details and national numbers the note does not need. Names and addresses cannot be recognised reliably: the user checks those. */
export function personalDetail(text){
  if(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i.test(text))return"an email address";
  if(/\b\d{2}[.\s]?\d{2}[.\s]?\d{2}[-\s]\d{3}[.\s]\d{2}\b/.test(text))return"a national register number";
  if(/\bBE\d{2}(?:\s?\d{4}){3}\b/i.test(text))return"a bank account number";
  if(/(?:\+32|\b0032)[\s./]?\(?0?\)?[1-9](?:[\s./]?\d){7,8}\b|\b04\d{2}[\s./]\d{2,3}[\s./]\d{2,3}(?:[\s./]\d{2})?\b|\b04\d{8}\b/.test(text))return"a phone number";
  return null;
}

export async function sendFeedback(env,args={},{toolNames=[],rateLimit=null,now=Date.now()}={}){
  if(args.user_confirmed!==true)return{error:"Not sent. Show the user the exact text first, and call again with user_confirmed true only after they agree to send it."};
  if(typeof args.message!=="string")return{error:"Not sent. message is required: the text the user agreed to send."};
  const message=args.message.replace(/\r\n?/g,"\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g," ").trim(),L=FEEDBACK_LIMITS;
  if(message.length<L.minChars||message.length>L.maxChars)return{error:"Not sent. The text must be "+L.minChars+" to "+L.maxChars+" characters; this is "+message.length+"."};
  const found=personalDetail(message);
  if(found)return{error:"Not sent. The text seems to contain "+found+". Leave it out, show the user the new text and ask again."};
  if(args.about_tool!=null&&!toolNames.includes(args.about_tool))return{error:"Not sent. about_tool must be the name of a tool of this server, or left out."};
  const db=env?.USER_FEEDBACK;
  if(!db)return{error:"Not sent. This server does not take feedback; the user can write to info@vecture.be."};
  if(rateLimit&&!(await rateLimit()))return{error:"Not sent. Too many notes in a short time; try again in a minute."};
  const date=day(now),reference=newReference();
  try{
    await db.prepare(TABLE).run();
    const same=await db.prepare("SELECT 1 AS n FROM feedback WHERE date=? AND message=? LIMIT 1").bind(date,message).first();
    if(same)return{error:"Not stored again: the same text was already received today."};
    // One statement, so that calls at the same moment cannot pass the daily limit together.
    const r=await db.prepare("INSERT INTO feedback(reference,date,about_tool,message) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM feedback WHERE date=?)<?")
      .bind(reference,date,args.about_tool??null,message,date,L.perDay).run();
    if(!r?.meta?.changes)return{error:"Not sent. The daily limit for notes is reached; try again tomorrow or write to info@vecture.be."};
  }catch{return{error:"Not sent. The note could not be stored; try again later or write to info@vecture.be."}}
  return{sent:true,reference,stored:{message,...(args.about_tool?{about_tool:args.about_tool}:{}),date},
    key_facts:["The note was sent to the makers of Belgium Data Desk. Reference: "+reference+".",
      "It is kept for up to 12 months, without anything about who sent it, so nobody can reply. To have it deleted sooner, write to info@vecture.be with the reference."]};
}

/** Weekly (wrangler.jsonc triggers): delete notes before they are 12 months old. */
export async function cleanFeedback(env,now=Date.now()){
  const db=env?.USER_FEEDBACK;if(!db)return{skipped:"no database"};
  await db.prepare(TABLE).run();
  const r=await db.prepare("DELETE FROM feedback WHERE date<=?").bind(day(now-FEEDBACK_LIMITS.keepDays*DAY)).run();
  return{deleted:r?.meta?.changes??0};
}
