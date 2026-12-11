// Private, explicit research retention; never imported by the public Worker.
// The store is content-addressed and append-only. A retained edition is NOT a
// reviewed/published edition, nor evidence of historic coverage or reuse rights.
import {createHash,randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {open,link,unlink,realpath,stat,rename} from "node:fs/promises";
import {parseWalloonPublicationExport} from "../lib/walloon-publications.mjs";
import {comparePublicationEditions} from "../lib/legislative-publication-changes.mjs";
import {verifyManifest,compareEditionEvidence} from "../lib/legislative-edition-manifest.mjs";
import {join} from "node:path";
import {auditExport} from "./audit-walloon-publications.mjs";

const maxRaw=20*1024*1024;
const maxBundle=32*1024*1024;
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const digest=id=>typeof id==="string"&&/^[a-f0-9]{64}$/.test(id);
const revision=id=>typeof id==="string"&&/^[a-f0-9]{40}$/.test(id);
const instant=s=>typeof s==="string"&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;

function captureEvidence(capture){
  const {startedAt,completedAt,evidence,normalizerRevision}=capture??{};
  if(!instant(startedAt)||!instant(completedAt)||startedAt>completedAt||!revision(normalizerRevision)||
    evidence?.observedOn!==startedAt.slice(0,10)||evidence?.inputScope!=="publisher_export")
    throw new TypeError("Expected timestamped publisher capture and pinned normalizer revision");
  return {startedAt,completedAt,normalizerRevision,evidence:structuredClone(evidence)};
}

function requireRetainable(report){
  // Count corroboration is deliberately insufficient by itself.
  const {coverage,retrieval,publisherMetadata:before,publisherMetadataAfter:after}=report;
  if(report.integrity!=="count_corroborated"||report.metadataComparison.status!=="matched_declarations"||
    coverage.sourceCoverage!=="not_established"||
    !before||!after||before.datasetId!=="pw_publicationsdetail"||after.datasetId!==before.datasetId||
    before.publisher!=="Parlement de Wallonie"||after.publisher!==before.publisher||
    typeof before.licenseUrl!=="string"||!before.licenseUrl.startsWith("https://")||
    (before.recordsCount!=null&&before.recordsCount!==coverage.inputRows)||
    (after.recordsCount!=null&&after.recordsCount!==coverage.inputRows)||
    retrieval.idFailures!==0||retrieval.referenceFailures!==0||retrieval.scopedReferenceFailures!==0)
    throw new Error("Capture does not meet private retention evidence gate");
}

export function prepareWalloonEdition(bytes,capture){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>maxRaw)throw new RangeError("Invalid source bytes");
  const input=captureEvidence(capture);
  // Re-audit the exact byte buffer, rather than trusting supplied report hashes.
  const raw=Buffer.from(bytes);
  const audit=auditExport(raw,input.evidence);
  requireRetainable(audit);
  const bundle={format:"walloon-publication-edition-v1",capture:input,
    reviewStatus:"unreviewed_private_research",sourceCoverage:"not_established",
    audit,rawBase64:raw.toString("base64")};
  const encoded=Buffer.from(JSON.stringify(bundle));
  if(encoded.length>maxBundle)throw new RangeError("Edition bundle exceeds byte budget");
  return {editionId:sha(encoded),encoded,audit};
}

async function privateDirectory(directory){
  // Caller must create an owner-only directory outside any published checkout.
  const root=await realpath(directory),info=await stat(root);
  if(!info.isDirectory()||(info.mode&0o077)!==0||
    (typeof process.getuid==="function"&&info.uid!==process.getuid()))
    throw new Error("Edition directory must be owned by the caller and private (0700)");
  return root;
}

async function readBundle(root,id){
  if(!digest(id))throw new TypeError("Invalid edition ID");
  const file=await open(join(root,id+".json"),constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const info=await file.stat();
    if(!info.isFile()||info.size>maxBundle||(info.mode&0o077)!==0)throw new Error("Invalid private edition file");
    const bytes=await file.readFile();
    if(bytes.length>maxBundle||sha(bytes)!==id)throw new Error("Edition content hash mismatch");
    return bytes;
  }finally{await file.close();}
}

export async function retainWalloonEdition(directory,bytes,capture){
  const root=await privateDirectory(directory);
  const {editionId,encoded,audit}=prepareWalloonEdition(bytes,capture);
  const target=join(root,editionId+".json");
  const temp=join(root,".edition-"+randomUUID()+".tmp");
  const file=await open(temp,"wx",0o600);
  try{
    try{await file.writeFile(encoded);await file.sync();}finally{await file.close();}
    try{
      // Hard link is an atomic no-clobber publication of a complete local file.
      await link(temp,target);
    }catch(error){
      if(error.code!=="EEXIST")throw error;
      await readBundle(root,editionId); // idempotent only for intact existing bytes
    }
  }finally{await unlink(temp);}
  const directoryHandle=await open(root,constants.O_RDONLY|constants.O_DIRECTORY);
  try{await directoryHandle.sync();}finally{await directoryHandle.close();}
  return {editionId,rawSha256:audit.rawSha256,reviewStatus:"unreviewed_private_research"};
}

export async function replayWalloonEdition(directory,editionId,{normalizerRevision}={}){
  const encoded=await readBundle(await privateDirectory(directory),editionId);
  const bundle=JSON.parse(encoded.toString("utf8"));
  if(bundle.format!=="walloon-publication-edition-v1"||bundle.reviewStatus!=="unreviewed_private_research"||
    bundle.sourceCoverage!=="not_established"||typeof bundle.rawBase64!=="string")
    throw new Error("Unrecognized edition bundle");
  if(!revision(normalizerRevision)||bundle.capture?.normalizerRevision!==normalizerRevision)
    throw new Error("Replay requires the recorded normalization revision");
  const bytes=Buffer.from(bundle.rawBase64,"base64");
  if(bytes.toString("base64")!==bundle.rawBase64)throw new Error("Invalid retained source encoding");
  const prepared=prepareWalloonEdition(bytes,bundle.capture);
  // Verify raw bytes, exact evidence, and recomputed normalized/report digest.
  if(prepared.editionId!==editionId)throw new Error("Recomputed edition evidence differs");
  return {editionId,bytes,capture:bundle.capture,audit:prepared.audit,reviewStatus:bundle.reviewStatus};
}


// One pointer per private source directory. Generation, not edition ID alone,
// is the compare-and-swap token, including when rolling back to an old ID.
const pointerName="active-walloon.json";
const maxPointer=64*1024;
async function readPointer(root){
  let file;
  try{file=await open(join(root,pointerName),constants.O_RDONLY|constants.O_NOFOLLOW);}
  catch(error){if(error.code==="ENOENT")return null;throw error;}
  try{
    const info=await file.stat();
    if(!info.isFile()||info.size>maxPointer||(info.mode&0o077)!==0)throw Error("Invalid activation pointer");
    const bytes=await file.readFile();
    if(bytes.length>maxPointer)throw Error("Oversized activation pointer");
    const pointer=JSON.parse(bytes.toString("utf8"));
    if(pointer.format!=="legislative-active-pointer-v1"||!Number.isSafeInteger(pointer.generation)||
      pointer.generation<1||!instant(pointer.activatedAt)||!["refresh","rollback"].includes(pointer.operation)||
      !digest(pointer.manifest?.evidence?.editionId)||
      (pointer.previousEditionId!==null&&!digest(pointer.previousEditionId)))
      throw Error("Invalid activation pointer");
    const replay=await replayWalloonEdition(root,pointer.manifest.evidence.editionId,
      {normalizerRevision:pointer.manifest.evidence.normalizerRevision});
    verifyManifest(replay,pointer.manifest);
    return {token:sha(bytes),pointer,replay};
  }finally{await file.close();}
}
// Internal verified read, including the exact replay used to validate the pointer.
export async function readVerifiedActiveWalloonEdition(directory){
  return readPointer(await privateDirectory(directory));
}
export async function readActiveWalloonEdition(directory){
  const current=await readVerifiedActiveWalloonEdition(directory);
  return current?{token:current.token,pointer:current.pointer}:null;
}
export async function activateWalloonEdition(directory,{manifest,expectedCurrent,operation="refresh",activatedAt}={}){
  if(expectedCurrent!==null&&!digest(expectedCurrent))throw Error("Explicit expected-current token required");
  if(!["refresh","rollback"].includes(operation)||!instant(activatedAt))throw Error("Invalid activation operation");
  const root=await privateDirectory(directory);
  const lock=join(root,".activation.lock");
  // Exclusive local writer lock. Crash recovery must be explicit and offline;
  // never infer that an old lock is safe to remove from age alone.
  const lockFile=await open(lock,"wx",0o600);
  let temp=null;
  try{
    await lockFile.writeFile(String(process.pid));await lockFile.sync();
    const current=await readPointer(root);
    if((current?.token??null)!==expectedCurrent)throw Error("Expected-current activation conflict");
    const replay=await replayWalloonEdition(root,manifest?.evidence?.editionId,
      {normalizerRevision:manifest?.evidence?.normalizerRevision});
    const verified=verifyManifest(replay,manifest);
    if(activatedAt<verified.review.reviewedAt||(current&&activatedAt<current.pointer.activatedAt))
      throw Error("Activation timestamp predates review or current activation");
    const comparison=current?compareEditionEvidence(current.replay,replay):null;
    let observedChanges=null;
    if(comparison&&!comparison.normalizerChanged&&comparison.observationOrder==="nonoverlapping_forward"){
      const normalize=r=>({normalizerRevision:r.capture.normalizerRevision,
        normalized:parseWalloonPublicationExport(new TextDecoder("utf-8",{fatal:true}).decode(r.bytes),r.capture.evidence)});
      observedChanges=comparePublicationEditions(normalize(current.replay),normalize(replay));
    }
    if(operation==="rollback"&&!current)throw Error("Rollback requires an active edition");
    if(operation==="refresh"&&comparison&&comparison.observationOrder!=="nonoverlapping_forward")
      throw Error("Refresh requires a later nonoverlapping observation");
    if(current&&current.pointer.manifest.evidence.editionId===replay.editionId)
      throw Error("Edition is already active");
    const generation=(current?.pointer.generation??0)+1;
    if(!Number.isSafeInteger(generation))throw Error("Activation generation exhausted");
    const pointer={format:"legislative-active-pointer-v1",generation,operation,activatedAt,
      previousEditionId:current?.replay.editionId??null,manifest:verified};
    const bytes=Buffer.from(JSON.stringify(pointer));
    if(bytes.length>maxPointer)throw Error("Activation pointer exceeds byte budget");
    temp=join(root,".activation-"+randomUUID()+".tmp");
    const file=await open(temp,"wx",0o600);
    try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
    // Complete pointer replacement is atomic on the same local filesystem.
    await rename(temp,join(root,pointerName));temp=null;
    const directoryHandle=await open(root,constants.O_RDONLY|constants.O_DIRECTORY);
    try{await directoryHandle.sync();}finally{await directoryHandle.close();}
    return {token:sha(bytes),pointer,comparison,observedChanges};
  }finally{
    try{if(temp)await unlink(temp).catch(error=>{if(error.code!=="ENOENT")throw error;});}
    finally{try{await lockFile.close();}finally{await unlink(lock);}}
  }
}
