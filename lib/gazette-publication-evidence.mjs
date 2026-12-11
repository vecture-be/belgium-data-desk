// Research-only: independently observed Gazette HTML metadata, never legal force.
import {searchChamberDossiers} from './chamber-dossier-search.mjs';

const HOST = 'https://www.ejustice.just.fgov.be';
const MONTHS = 'januari februari maart april mei juni juli augustus september oktober november december'.split(' ');
const clean = s => typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim() : '';
function iso(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s);
  return Number.isFinite(+d) && d.toISOString().slice(0,10) === s ? s : null;
}
function dutchDate(s) {
  const m = clean(s).toLowerCase().match(/^(\d{1,2}) ([a-z]+) (\d{4})$/);
  if (!m || !MONTHS.includes(m[2])) return null;
  return iso(m[3]+'-'+String(MONTHS.indexOf(m[2])+1).padStart(2,'0')+'-'+m[1].padStart(2,'0'));
}
function ref(s) {
  const m = clean(s).match(/^(?:K)?(\d{2})(?:K|-| )(\d{4})(?:\/\d{1,3})?$/i);
  return m ? m[1]+'K'+m[2] : null;
}
function sourceURL(raw, path, required) {
  try {
    const u = new URL(raw);
    if (u.origin !== HOST || u.username || u.password || u.hash || u.pathname !== path) return false;
    return Object.entries(required).every(([k,v]) => u.searchParams.getAll(k).length === 1 && u.searchParams.get(k) === String(v));
  } catch { return false; }
}
// Input fields are independently extracted from the summary and article bodies.
// A requested URL/date is not by itself evidence that a publication was returned.
export function reconcileGazettePublication(dossier, evidence) {
  const out = { dossierReference: ref(dossier?.reference), status:'unverified', publication:null,
    chamberReported:{actDate:dossier?.actDate ?? null, publicationDate:dossier?.publicationDate ?? null, outcome:dossier?.outcome ?? null},
    discrepancies:[], legalForce:'not_established' };
  const reject = reason => ({...out, reason});
  if (!out.dossierReference) return reject('invalid_dossier_reference');
  if (!evidence || typeof evidence !== 'object') return reject('missing_evidence');
  const {numac, summary, article, observedOn} = evidence;
  if (typeof numac !== 'string' || !/^\d{10}$/.test(numac) || /^0+$/.test(numac) || !iso(observedOn)) return reject('invalid_identity_or_observation');
  const heading = clean(summary?.heading).match(/^Belgisch Staatsblad van (.+)$/i);
  const publicationDate = heading && dutchDate(heading[1]);
  const edition = summary?.edition;
  if (!publicationDate || publicationDate > observedOn || !Number.isInteger(edition) || edition < 1 || edition > 99 ||
      summary?.numac !== numac || !sourceURL(summary?.url,'/cgi/summary.pl',{language:'nl',sum_date:publicationDate,s_editie:edition}))
    return reject('invalid_summary_evidence');
  if (!sourceURL(article?.url,'/cgi/article.pl',{language:'nl',lg_txt:'n',numac_search:numac,sum_date:publicationDate}) ||
      !sourceURL(summary?.articleUrl,'/cgi/article.pl',{language:'nl',lg_txt:'n',numac_search:numac,sum_date:publicationDate}))
    return reject('article_identity_not_corroborated');
  const entry = clean(summary?.entry).match(/^(\d{1,2} [a-z]+ \d{4})\s*\.\s*-\s*(.+?),\s*bl\.\s*(\d+)\.?$/i);
  const title = clean(article?.heading).match(/^(\d{1,2} [a-z]+ \d{4})\s*\.\s*-\s*(.+)$/i);
  const actDate = title && dutchDate(title[1]);
  const normalizeTitle = s => clean(s).replace(/\s+\(\d+\)$/,'').toLowerCase();
  if (!entry || !title || !actDate || dutchDate(entry[1]) !== actDate || actDate > publicationDate ||
      normalizeTitle(entry[2]) !== normalizeTitle(title[2]) || !/^(?:wet\b|programmawet\b)/i.test(title[2]))
    return reject('article_summary_disagreement');
  // Only an explicit, independently extracted Gazette Chamber footnote can link
  // a dossier. No inference from topic/title, article body or requested number.
  const refs = article?.chamberReferences;
  if (!Array.isArray(refs) || refs.length !== 1 || ref(refs[0]) !== out.dossierReference)
    return reject('missing_or_conflicting_chamber_reference');
  const page = Number(entry[3]);
  if (!Number.isSafeInteger(page) || page <= 0) return reject('invalid_page');
  const discrepancies = [];
  for (const [field,actual] of [['actDate',actDate],['publicationDate',publicationDate]]) {
    const reported = out.chamberReported[field];
    if (reported != null && reported !== '' && reported !== actual) discrepancies.push({field,reported,observed:actual});
  }
  if (['rejected','withdrawn','pending','without_object','lapsed'].includes(out.chamberReported.outcome))
    discrepancies.push({field:'outcome',reported:out.chamberReported.outcome,observed:'gazette_publication'});
  const reversed = actDate !== publicationDate && out.chamberReported.actDate === publicationDate && out.chamberReported.publicationDate === actDate;
  return {...out,status:discrepancies.length ? 'publication_observed_chamber_disagreement' : 'publication_observed',
    discrepancies, dateSwapObserved:reversed,
    publication:{numac,actDate,publicationDate,edition,page,observedOn,articleUrl:article.url,summaryUrl:summary.url,
      evidenceKind:'official_gazette_html_summary_and_chamber_footnote',authenticPdfVerified:false}};
}

// Bridge the integration branch's normalized Chamber dossier without changing it.
// Missing or invalid source fields stay unknown; never substitute Gazette dates.
export function reconcileNormalizedChamberDossier(dossier, evidence) {
  const reference = dossier?.nativeReference;
  const nativeId = dossier?.sourceDossierId;
  const validIdentity = typeof reference === 'string' && /^\d{2}K\d{4}$/.test(reference) &&
    typeof nativeId === 'string' && /^\d{1,20}$/.test(nativeId) &&
    dossier.id === 'be:chamber:dossier:'+reference.replace('K',':') &&
    dossier.jurisdiction === 'be-federal';
  const fields = dossier?.publicationEvidence;
  const procedural = dossier?.proceduralEvidence;
  const status = procedural?.chamberStatus;
  const statuses = {
    adopted_by_chamber: 'adopted', rejected_by_chamber: 'rejected',
    withdrawn_in_chamber: 'withdrawn', pending_in_chamber: 'pending',
    without_object_in_chamber: 'without_object'
  };
  const dateField = field => {
    const date = iso(field?.date);
    return date && field.raw === date.replaceAll('-','') ? date : null;
  };
  const result = reconcileGazettePublication({
    reference: validIdentity ? reference : null,
    actDate: dateField(fields?.lawDate),
    publicationDate: dateField(fields?.gazetteDate),
    outcome: Object.hasOwn(statuses,status) ? statuses[status] : null
  }, evidence);
  return {...result, chamberSourceDossierId: validIdentity ? nativeId : null,
    chamberSourceStatus: typeof status === 'string' ? status : null,
    chamberPublicationFields: typeof procedural?.publicationFields === 'string' ? procedural.publicationFields : null,
    chamberReportedRaw: {
      actDate: typeof fields?.lawDate?.raw === 'string' ? fields.lawDate.raw : null,
      publicationDate: typeof fields?.gazetteDate?.raw === 'string' ? fields.gazetteDate.raw : null,
      gazetteNumber: typeof fields?.gazetteNumber === 'string' ? fields.gazetteNumber : null
    }};
}

// Replay the existing Gazette audit envelope against observed Chamber rows.
// Never use the audit's manually specified Chamber dates in place of observed
// XML. Hashes bind the caller's claimed captures, not publisher authentication.
// This performs no network access, persistence or relationship graph mutation.
export function reconcileCapturedGazetteRows(dossiers, rows) {
  if (!Array.isArray(dossiers) || dossiers.length > 6000 ||
      !Array.isArray(rows) || rows.length > 64) throw new TypeError('Invalid bounded federal evidence batch');
  const validRef = r => typeof r === 'string' && /^\d{2}K\d{4}$/.test(r);
  const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  const refs = new Map(), numacs = new Map(), observed = new Map();
  for (const d of dossiers) {
    if (!validRef(d?.nativeReference) || observed.has(d.nativeReference))
      throw new Error('Invalid or duplicate Chamber dossier identity');
    observed.set(d.nativeReference, d);
  }
  const scoped = new Map();
  for (const d of dossiers) {
    const key = d.nativeReference.slice(0,2)+':'+d.sourceDossierId;
    scoped.set(key,(scoped.get(key)??0)+1);
  }
  for (const row of rows) {
    const reference = row?.dossier?.reference;
    if (!validRef(reference)) throw new TypeError('Invalid Gazette control reference');
    refs.set(reference,(refs.get(reference)??0)+1);
    const numac=row?.evidence?.numac;
    if (typeof numac==='string' && /^\d{10}$/.test(numac))
      numacs.set(numac,(numacs.get(numac)??0)+1);
  }
  const out=[];
  for (const row of rows) {
    const reference=row.dossier.reference, numac=row?.evidence?.numac;
    const unverified = reason => ({reference,status:'unverified',reason,legalForce:'not_established'});
    if (refs.get(reference)!==1 || numacs.get(numac)>1) {
      out.push(unverified('contested_gazette_identity')); continue;
    }
    const d=observed.get(reference);
    if (!d) { out.push(unverified('dossier_not_observed')); continue; }
    if (scoped.get(reference.slice(0,2)+':'+d.sourceDossierId)!==1) {
      out.push(unverified('contested_chamber_identity')); continue;
    }
    const source=d.source;
    if (!digest(source?.sha256) || typeof source?.observedAt!=='string' ||
        !Number.isFinite(Date.parse(source.observedAt)) ||
        !Number.isSafeInteger(source.bytes) || source.bytes<1) {
      out.push(unverified('unbound_chamber_capture')); continue;
    }
    let found;
    try { found=searchChamberDossiers([d],reference); }
    catch { out.push(unverified('uncorroborated_chamber_identity')); continue; }
    if (found.match!=='exact_dossier' || found.total!==1) {
      out.push(unverified('uncorroborated_chamber_identity')); continue;
    }
    if (row.error || !digest(row.hashes?.summary) || !digest(row.hashes?.article)) {
      out.push(unverified('gazette_capture_unavailable_or_unbound')); continue;
    }
    const result=reconcileNormalizedChamberDossier(d,row.evidence);
    if (!result.publication) {
      out.push(unverified(result.reason??'gazette_reconciliation_failed')); continue;
    }
    // Preserve the disagreement; never overwrite the Chamber source date.
    out.push({reference,status:result.status,publication:result.publication,
      discrepancies:result.discrepancies,dateSwapObserved:result.dateSwapObserved,
      chamberReported:result.chamberReported,chamberReportedRaw:result.chamberReportedRaw,
      sourceHashes:{chamber:source.sha256,summary:row.hashes.summary,article:row.hashes.article},
      evidenceVerification:'caller_supplied_audit_metadata_not_publisher_authentication',
      legalForce:'not_established'});
  }
  return out.sort((a,b)=>a.reference.localeCompare(b.reference));
}
