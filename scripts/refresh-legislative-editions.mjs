// No downloader here: use the canonical retained publisher edition and an
// independently supplied, authenticated review. No raw publisher bytes logged.
import {replayWalloonEdition,activateWalloonEdition} from "./legislative-edition-store.mjs";
import {reviewManifest} from "../lib/legislative-edition-manifest.mjs";

export async function refreshReviewedWalloonEdition(directory,request={}){
  const {editionId,normalizerRevision,review,expectedCurrent,activatedAt,operation="refresh"}=request;
  let manifest;
  try{
    const replay=await replayWalloonEdition(directory,editionId,{normalizerRevision});
    manifest=reviewManifest(replay,review);
  }catch{
    // Logical quarantine: do not copy, mutate, or publish rejected material.
    // Operational failure during activation is NOT a quarantine success.
    return {status:"quarantined_candidate",reason:"replay_or_review_failed",editionId:
      typeof editionId==="string"&&/^[a-f0-9]{64}$/.test(editionId)?editionId:null};
  }
  const activation=await activateWalloonEdition(directory,{manifest,expectedCurrent,activatedAt,operation});
  return {status:"activated",...activation};
}
