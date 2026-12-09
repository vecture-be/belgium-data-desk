// Calendar-label coverage for one fixed site, direction and count type.
// This is not a UTC timestamp reconstruction or an uptime estimator.
import {inspectAwvObservation} from "./awv-observation-v1.mjs";
const MIN=60000,DAY=1440*MIN;
const lastSunday=(y,m)=>{const d=new Date(Date.UTC(y,m,0));return d.getUTCDate()-d.getUTCDay()};
export function expectedAwvCalendar(month,interval){
  if(!/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/.test(month)||![15,60].includes(interval))return null;
  const [year,m]=month.split("-").map(Number),start=Date.UTC(year,m-1,1),days=(Date.UTC(year,m,1)-start)/DAY;
  const perDay=1440/interval,labels=new Uint8Array(days*perDay).fill(1);
  if(m===3||m===10){
    const first=(lastSunday(year,m)-1)*perDay+120/interval;
    for(let i=0;i<60/interval;i++)labels[first+i]=m===3?0:2;
  }
  return{start,days,interval,labels,expected:labels.reduce((a,b)=>a+b,0)};
}
export const AWV_STREAM_FIELDS=["site_id","direction","records","numeric_records","zero_records","blank_records","published_count_sum","expected_calendar_slots","matched_calendar_slots","missing_calendar_slots","excess_calendar_slots","off_grid_records","invalid_records","ambiguous_records","first_start_day","last_start_day"];
export const AWV_DAILY_FIELDS=["published_count_sum","matched_calendar_slots","numeric_records","zero_records","ambiguous_local_records"];
export const awvDailyShard=id=>Number(String(id).slice(-1))%4;
export function createAwvCalendarAudit(month,siteReferences,{maxStreams=1000,includeDaily=false}={}){
  const streams=new Map(),calendars=new Map();let rejected=0,otherTypes=0;
  function calendar(interval){
    if(!calendars.has(interval))calendars.set(interval,expectedAwvCalendar(month,interval));
    return calendars.get(interval);
  }
  return{observe(values){
    const v=inspectAwvObservation(values,month);
    if(!v.shape||!v.site||!["IN","OUT","IN/OUT"].includes(v.direction)){rejected++;return}
    if(v.type!=="FIETSERS"){otherTypes++;return}
    const site=siteReferences.get(v.site),cal=site&&calendar(site.interval);
    if(!cal){rejected++;return}
    const key=JSON.stringify([v.site,v.direction]);
    let s=streams.get(key);
    if(!s){
      if(streams.size>=maxStreams){rejected++;return}
      s={site:v.site,direction:v.direction,cal,seen:new Uint8Array(cal.labels.length),records:0,numeric:0,zero:0,blank:0,sum:0n,matched:0,excess:0,offGrid:0,invalid:0,ambiguous:0,first:Infinity,last:-Infinity};
      if(includeDaily)s.daily=Array.from({length:cal.days},()=>({sum:0n,matched:0,numeric:0,zero:0,ambiguous:0}));
      streams.set(key,s);
    }
    s.records++;
    if(v.issues.length){s.invalid++;return}
    if(v.ambiguous)s.ambiguous++;
    const index=(v.fromWall-cal.start)/(MIN*cal.interval);
    // Transition wall-clock intervals cannot establish elapsed duration;
    // ordinary intervals must match the site reference interval.
    if(!Number.isInteger(index)||index<0||index>=cal.labels.length||(!v.transition&&v.wallMinutes!==cal.interval)){s.offGrid++;return}
    if(s.seen[index]>=cal.labels[index]){s.excess++;return}
    s.seen[index]++;s.matched++;
    const day=Math.floor((v.fromWall-cal.start)/DAY)+1;
    s.first=Math.min(s.first,day);s.last=Math.max(s.last,day);
    const d=s.daily?.[day-1];if(d){d.matched++;if(v.ambiguous)d.ambiguous++}
    if(v.countState==="blank"){s.blank++;return}
    s.numeric++;if(v.zero)s.zero++;s.sum+=BigInt(values[5]);
    if(d){d.numeric++;if(v.zero)d.zero++;d.sum+=BigInt(values[5])}
  },finish(){
    const rows=[...streams.values()].sort((a,b)=>a.site.localeCompare(b.site)||a.direction.localeCompare(b.direction)).map(s=>[
      s.site,s.direction,s.records,s.numeric,s.zero,s.blank,
      s.numeric>0&&!s.invalid&&!s.excess&&!s.offGrid&&s.sum<=BigInt(Number.MAX_SAFE_INTEGER)?Number(s.sum):null,
      s.cal.expected,s.matched,s.cal.expected-s.matched,s.excess,s.offGrid,s.invalid,s.ambiguous,
      Number.isFinite(s.first)?s.first:null,Number.isFinite(s.last)?s.last:null
    ]);
    const daily=includeDaily?[...streams.values()].sort((a,b)=>a.site.localeCompare(b.site)||a.direction.localeCompare(b.direction)).map(s=>{
      const cal=s.cal,perDay=1440/cal.interval,transitionIndex=Number(month.slice(5))===10?(lastSunday(Number(month.slice(0,4)),10)-1)*perDay+120/cal.interval:null;
      const transition=transitionIndex===null?null:Array.from({length:60/cal.interval},(_,i)=>s.seen[transitionIndex+i]);
      // A stream with invalid/excess/off-grid rows cannot yield reliable daily
      // sums even if its other daily slots happened to reconcile.
      const eligible=!s.invalid&&!s.excess&&!s.offGrid&&s.sum<=BigInt(Number.MAX_SAFE_INTEGER);
      return{site_id:s.site,direction:s.direction,days:s.daily.map(d=>[eligible&&d.numeric?Number(d.sum):null,d.matched,d.numeric,d.zero,d.ambiguous]),autumn_02_start_multiplicity:transition};
    }):undefined;
    return{fields:AWV_STREAM_FIELDS,rows,rejected_records:rejected,other_count_type_records:otherTypes,...(daily?{daily_fields:AWV_DAILY_FIELDS,daily}: {})};
  }};
}
