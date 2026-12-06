// The live answer tools, in the order tools/list shows them. Adding a tool = one file in this folder plus one line here
// (scripts/new-tool.mjs does both). Everything else (tools/list, dispatch, search hints, upstream allow-lists, contract tests)
// is derived from these definitions. See docs/adding-a-tool.md.
import subsurfaceAtLocation from "./subsurface-at-location.mjs";
import getSubsurfaceRecord from "./get-subsurface-record.mjs";
import searchSubsurface from "./search-subsurface.mjs";
import belgianStatistics from "./belgian-statistics.mjs";
import airQuality from "./air-quality.mjs";
import floodRisk from "./flood-risk.mjs";
import riverLevels from "./river-levels.mjs";
import weather from "./weather.mjs";
import trainPunctuality from "./train-punctuality.mjs";
import realEstatePrices from "./real-estate-prices.mjs";
import electricityGrid from "./electricity-grid.mjs";
import heritageAtLocation from "./heritage-at-location.mjs";
import zoningAtLocation from "./zoning-at-location.mjs";
import historicalStatistics from "./historical-statistics.mjs";
import queryStructuredDataset from "./query-structured-dataset.mjs";
import bankruptcyStatistics from "./bankruptcy-statistics.mjs";
import vatEnterpriseStatistics from "./vat-enterprise-statistics.mjs";
// local_decisions (./local-decisions.mjs) is built and tested but not listed: Lokaal Beslist answers requests from Cloudflare's network
// with a bot check ("Making sure you're not a bot!"). List it again once Lokaal Beslist lets this service through.

export const LIVE_TOOLS=Object.freeze([
  subsurfaceAtLocation,
  getSubsurfaceRecord,
  searchSubsurface,
  belgianStatistics,
  airQuality,
  floodRisk,
  heritageAtLocation,
  zoningAtLocation,
  realEstatePrices,
  riverLevels,
  weather,
  trainPunctuality,
  electricityGrid,
  historicalStatistics,
  queryStructuredDataset,
  bankruptcyStatistics,
  vatEnterpriseStatistics
]);

const byName=new Map();
for(const t of LIVE_TOOLS){
  if(byName.has(t.name))throw new Error("tool "+t.name+" is registered twice");
  byName.set(t.name,t);
}
export const liveTool=name=>byName.get(name)||null;

/** Search hints: [words, tool name, hint] for each tool that declares routing. A query word may match only one tool. */
export const ROUTING=Object.freeze(LIVE_TOOLS.filter(t=>t.routing).map(t=>[t.routing.words,t.name,t.routing.hint]));
