// COCOF: ordinary external page links only, pending commercial reuse clearance.
// A reviewed locator is not a native document identifier or legal status.
export const COCOF_SOURCE = 'be.brussels.cocof.parliament';
const origin = 'https://www.parlementfrancophone.brussels';
export const COCOF_TERMS = origin + '/mentions-legales';
export const COCOF_COLLECTION = origin + '/documents/documents-parlementaires';

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// Deliberately validate the entire original locator, not URL-normalized input.
// No PDF, download, query, fragment, userinfo, redirect, encoding or alternate host.
export function classifyCocofPage(url) {
  if (typeof url !== 'string' || url.length > 1024) return null;
  if (url === COCOF_COLLECTION) return 'collection';
  const prefix = origin + '/documents/';
  if (!url.startsWith(prefix)) return null;
  const slug = url.slice(prefix.length);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || /[^a-z0-9-]/.test(slug)) return null;
  return 'document_page';
}

const expectedKeys = ['kind', 'observedOn', 'termsUrl', 'url'];
function assertReview(record, asOf) {
  if (!record || typeof record !== 'object' || Array.isArray(record) ||
      Object.keys(record).sort().join(',') !== expectedKeys.join(',')) {
    throw new TypeError('Expected link-only review receipt (no source content)');
  }
  if (record.kind !== classifyCocofPage(record.url) || record.kind === null ||
      record.termsUrl !== COCOF_TERMS || !validDay(record.observedOn) ||
      record.observedOn > asOf) {
    throw new TypeError('Invalid COCOF review receipt');
  }
}

// Input is an internal manually reviewed receipt, never an untrusted request body.
// No network access, source content or production integration.
export function createCocofLinkDirectory(receipts, { asOf, maxReviewAgeDays = 30 } = {}) {
  if (!validDay(asOf) || !Number.isInteger(maxReviewAgeDays) ||
      maxReviewAgeDays < 0 || maxReviewAgeDays > 365 ||
      !Array.isArray(receipts) || receipts.length > 1000) {
    throw new TypeError('Invalid directory scope');
  }
  const pages = new Map();
  for (const receipt of receipts) {
    assertReview(receipt, asOf);
    if (pages.has(receipt.url)) throw new TypeError('Duplicate reviewed locator');
    pages.set(receipt.url, Object.freeze({ ...receipt }));
  }
  const daysOld = day => (Date.parse(asOf) - Date.parse(day)) / 86400000;
  const fresh = receipt => daysOld(receipt.observedOn) <= maxReviewAgeDays;
  const describe = receipt => ({
    source: COCOF_SOURCE, locatorType: receipt.kind,
    url: receipt.url, observedOn: receipt.observedOn,
    termsUrl: receipt.termsUrl, rights: 'link_only',
    contentCoverage: 'not_ingested', legalStatus: 'not_assessed',
    nativeIdentity: 'not_verified'
  });
  function resolve(url) {
    if (!classifyCocofPage(url)) return { state: 'invalid_locator' };
    const receipt = pages.get(url);
    if (!receipt) return { state: 'unreviewed_locator' };
    if (!fresh(receipt)) return { state: 'review_expired' };
    return { state: 'reviewed_link', ...describe(receipt) };
  }
  return Object.freeze({
    resolve,
    coverage() {
      const current = [...pages.values()].filter(fresh);
      return {
        source: COCOF_SOURCE, scope: 'reviewed_links_only',
        reviewedLocators: pages.size, currentLocators: current.length,
        expiredLocators: pages.size - current.length,
        historicalCompleteness: 'unknown', sourceAvailability: 'not_live_checked',
        contentCoverage: 'not_ingested', commercialReuse: 'not_cleared'
      };
    },
    authorize(operation, url) {
      // Only a human-followable external link is permitted by this research policy.
      // All other operations fail closed; rights approval requires a new reviewed policy.
      if (operation !== 'external_page_link') {
        return { allowed: false, reason: 'commercial_reuse_not_cleared' };
      }
      const result = resolve(url);
      return result.state === 'reviewed_link'
        ? { allowed: true, reason: 'reviewed_external_page_link', url: result.url }
        : { allowed: false, reason: result.state };
    }
  });
}
