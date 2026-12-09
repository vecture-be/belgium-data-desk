import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {awvReviewedMonths,awvReviewedMonthAudit} from "../public/awv-audit-evidence-v1.mjs";
import {createAwvCalendarAudit,awvDailyShard} from "../public/awv-calendar-v1.mjs";
import {awvDailySelection,validateAwvDailyStream} from "../lib/awv-daily-evidence.mjs";
import {validateAwvCalendarAsset,reviewedAwvCalendar} from "../lib/awv-calendar-evidence.mjs";
const assets={};
const load=async path=>assets[path]=JSON.parse(await fs.readFile(new URL("../public"+path,import.meta.url),"utf8"));
let streams=0;
for(const month of awvReviewedMonths()){
  const monthly=await load("/relationships/awv-calendar-"+month+".json");
  const checked=validateAwvCalendarAsset(monthly,month);assert.ok(checked);
  for(let shard=0;shard<4;shard++)await load("/relationships/awv-daily-"+month+"-"+shard+".json");
  const unique=new Set(),multiplicities={};
  for(let shard=0;shard<4;shard++){
    const daily=assets["/relationships/awv-daily-"+month+"-"+shard+".json"];
    for(const s of daily.streams){const key=s.site_id+"|"+s.direction;assert.ok(!unique.has(key));unique.add(key);assert.equal(awvDailyShard(s.site_id),shard)}
  }
  for(const {row} of monthly.rows){
    const site=checked.sites.get(row[0]),daily=assets["/relationships/awv-daily-"+month+"-"+awvDailyShard(row[0])+".json"];
    const result=validateAwvDailyStream(daily,monthly,site,row);assert.ok(result,month+" "+row[0]+" "+row[1]);streams++;
    const key=JSON.stringify(result.transition);multiplicities[key]=(multiplicities[key]||0)+1;
  }
  assert.equal(unique.size,monthly.rows.length);
  if(month==="2026-10")assert.deepEqual(multiplicities,{"[1,1,1,1]":284,"[0,0,0,0]":6,"[1]":2});
}
assert.equal(streams,awvReviewedMonths().reduce((n,m)=>n+awvReviewedMonthAudit(m).distinct_site_ids*2,0));
assert.equal(streams,1442);
const reader={origin:"https://data.vecture.be",json:async p=>assets[p]};
const get=q=>reviewedAwvCalendar(reader,awvDailySelection(q));
const oct=await get("AWV fietstellingen site 100038932 IN 2026-10-25");
assert.equal(oct.status,"reviewed_daily_stream_evidence");assert.equal(oct.rows[0].published_count_sum,989);assert.equal(oct.rows[0].expected_calendar_slots,100);assert.equal(oct.rows[0].matched_calendar_slots,96);assert.deepEqual(oct.autumn_02_start_multiplicity,[1,1,1,1]);
const nov=await get("AWV fietstellingen site 100038932 IN 2026-11-01");assert.equal(nov.rows[0].published_count_sum,1163);assert.equal(nov.rows[0].coverage_status,"all_expected_calendar_labels_present");
const gap=await get("AWV fietstellingen site 300026110 IN 2026-11-27");assert.equal(gap.rows[0].published_count_sum,null);assert.equal(gap.rows[0].matched_calendar_slots,0);assert.equal(gap.rows[0].coverage_status,"no_observed_calendar_labels");
const zero=await get("AWV fietstellingen site 300026110 IN 2026-11-26");assert.equal(zero.rows[0].published_count_sum,0);assert.equal(zero.rows[0].matched_calendar_slots,13);assert.equal(zero.rows[0].coverage_status,"incomplete_or_anomalous_calendar_coverage");
const series=await get("AWV fietstellingen site 100038932 IN 2026-11 per dag");assert.equal(series.daily_series.length,30);assert.equal(series.daily_series.reduce((n,r)=>n+r[1],0),58866);
assert.equal((await get("AWV fietstellingen site 100038932 IN 2026-11-31")).status,"invalid_calendar_date");
assert.equal((await get("AWV fietstellingen site 99999999999 IN 2026-11-01")).status,"no_matching_observed_stream");
assert.equal((await get("AWV fietstellingen site 100038932 IN 2026-12-01")).status,"month_not_audited");
for(const q of ["AWV fietstellingen site 1 2026-11-01","AWV fietstellingen site 1 IN 2026-11-01 vs 2026-11-02","AWV fietstellingen gemeente Kortrijk 2026-11-01","AWV fietstellingen site 1 IN 2026-11-01 per uur"])assert.equal(awvDailySelection(q),null);
const monthly=assets["/relationships/awv-calendar-2026-11.json"],site=monthly.sites.find(s=>s.site_id==="100038932"),stream=monthly.rows.find(x=>x.row[0]===site.site_id&&x.row[1]==="IN").row,path="/relationships/awv-daily-2026-11-"+awvDailyShard(site.site_id)+".json";
const corrupt=structuredClone(assets[path]);corrupt.streams.find(s=>s.site_id===site.site_id&&s.direction==="IN").days[0][0]++;
assert.equal(validateAwvDailyStream(corrupt,monthly,site,stream),null);
assert.equal(validateAwvDailyStream({...assets[path],source_sha256:"0".repeat(64)},monthly,site,stream),null);
const a=createAwvCalendarAudit("2026-10",new Map([["1",{interval:15}]]),{includeDaily:true});
for(const n of ["0","3"])a.observe(["1","IN","FIETSERS","2026-10-25 02:00:00","2026-10-25 02:15:00",n]);
const d=a.finish().daily[0];assert.deepEqual(d.autumn_02_start_multiplicity,[2,0,0,0]);assert.deepEqual(d.days[24],[3,2,2,1,2]);assert.equal(d.days[23][0],null);
console.log("AWV daily evidence tests passed: "+streams+" complete stream reconciliations, real zero vs missing days, autumn multiplicities and tamper rejection");
