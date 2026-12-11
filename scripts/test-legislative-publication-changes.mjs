import assert from "node:assert/strict";
import {comparePublicationEditions} from "../lib/legislative-publication-changes.mjs";
import {normalizeWalloonPublications} from "../lib/walloon-publications.mjs";
import {rows} from "../research/legislation/walloon-publications-sample.mjs";

// Real source metadata replay; all alterations below are synthetic, not events.
const normalizerRevision="2883eecba5096b871e0685f08b6ac1deba9ad971";
const edition=(input,observedOn="2026-12-10",inputScope="sample")=>({
  normalizerRevision,normalized:normalizeWalloonPublications(input,{observedOn,inputScope})
});
const before=edition(rows);
const reordered=edition([...rows].reverse(),"2026-12-11");
const unchanged=comparePublicationEditions(before,reordered);
assert.equal(unchanged.totalChanges,0);
assert.equal(unchanged.totals.unchanged,rows.length);
assert.equal(unchanged.observations.ordering,"ordered_by_observation_day");

const row=rows[0], id="be:walloon-parliament:publication:"+row.pub_id;
const changed=edition([{...row,pub_titre:row.pub_titre+" [synthetic correction]"},...rows.slice(1)]);
const metadata=comparePublicationEditions(before,changed);
assert.deepEqual(metadata.changes,[{id,kind:"observed_metadata_changed",changedFields:["title"],representationFields:[]}]);
assert.equal(metadata.observations.ordering,"same_day_order_unverified");
assert.equal(metadata.legalStatus,"not_established");
assert.deepEqual(comparePublicationEditions(before,edition([...rows,row])).changes,
  [{id,kind:"representation_only_changed",representationFields:["sourceRowCount"]}]);

const media="https://www.parlement-wallonie.be/pwpages?p=podcast&id_ag=123";
assert.deepEqual(comparePublicationEditions(before,edition([...rows,{...row,pub_audiovideo:media}])).changes,
  [{id,kind:"observed_metadata_changed",changedFields:["mediaReferences"],representationFields:["sourceRowCount"]}]);
const replace=edition([{...row,pub_id:"999999"},...rows.slice(1)]);
const delta=comparePublicationEditions(before,replace,{limit:1});
assert.equal(delta.totals.newlyObserved,1);
assert.equal(delta.totals.noLongerObserved,1);
assert.equal(delta.coverage,"not_established");
assert.equal(delta.totalChanges,2);
assert.equal(delta.truncated,true);
assert.deepEqual(comparePublicationEditions(before,replace).changes.map(c=>c.kind),["no_longer_observed","newly_observed"]);

assert.throws(()=>comparePublicationEditions(reordered,before),/order reversed/);
assert.throws(()=>comparePublicationEditions(before,{...changed,normalizerRevision:"1".repeat(40)}),/same normalizer/);
assert.throws(()=>comparePublicationEditions(before,edition(rows,"2026-12-10","publisher_export")),/input scope/);
assert.throws(()=>comparePublicationEditions(before,edition([...rows,{...row,pub_titre:"conflict"}])),/quarantined/);
const broken=structuredClone(before);
broken.normalized.records[0].sourceRowCount++;
assert.throws(()=>comparePublicationEditions(before,broken),/row accounting/);
console.log("Legislative publication changes: source-sample replay, identity, accounting and observation semantics passed");
