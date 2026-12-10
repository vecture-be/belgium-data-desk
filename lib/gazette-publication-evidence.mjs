// Research-only: independently observed Gazette HTML metadata, never legal force.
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
  if (out.chamberReported.outcome && out.chamberReported.outcome !== 'adopted')
    discrepancies.push({field:'outcome',reported:out.chamberReported.outcome,observed:'gazette_publication'});
  const reversed = actDate !== publicationDate && out.chamberReported.actDate === publicationDate && out.chamberReported.publicationDate === actDate;
  return {...out,status:discrepancies.length ? 'publication_observed_chamber_disagreement' : 'publication_observed',
    discrepancies, dateSwapObserved:reversed,
    publication:{numac,actDate,publicationDate,edition,page,observedOn,articleUrl:article.url,summaryUrl:summary.url,
      evidenceKind:'official_gazette_html_summary_and_chamber_footnote',authenticPdfVerified:false}};
}
