import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COCOF_TERMS, COCOF_COLLECTION, classifyCocofPage, createCocofLinkDirectory } from '../lib/cocof-link-evidence.mjs';

// These are ordinary links to complete publisher pages, not copied metadata.
// All four were manually inspected 2026-12-10; no source content retained.
const amendment = 'https://www.parlementfrancophone.brussels/documents/projet-037768-du-2026-04-16-a-08-23-02';
const project = 'https://www.parlementfrancophone.brussels/documents/projet-de-decret-contenant-le-budget-general-des-depenses-de-la-commission-communautaire-francaise-pour-lannee-budgetaire-2026';
const meeting = 'https://www.parlementfrancophone.brussels/documents/compte-rendu-de-la-seance-pleniere-des-16-et-17-avril-2026';
const date = '2026-12-10';
const receipt = url => ({ url, kind: classifyCocofPage(url), observedOn: date, termsUrl: COCOF_TERMS });
const make = (records = [COCOF_COLLECTION, amendment, project, meeting].map(receipt), options = {}) =>
  createCocofLinkDirectory(records, { asOf: date, ...options });

test('official page controls remain distinct locators, not legal identities', () => {
  const d = make();
  assert.equal(d.resolve(COCOF_COLLECTION).locatorType, 'collection');
  for (const url of [amendment, project, meeting]) {
    const value = d.resolve(url);
    assert.equal(value.state, 'reviewed_link');
    assert.equal(value.url, url);
    assert.equal(value.nativeIdentity, 'not_verified');
    assert.equal(value.legalStatus, 'not_assessed');
    assert.equal(value.rights, 'link_only');
  }
  assert.equal(d.coverage().currentLocators, 4);
  assert.equal(d.coverage().historicalCompleteness, 'unknown');
});

test('reject non-page and noncanonical locators without fetching', () => {
  for (const url of [
    amendment + '/document', amendment + '?download=1', amendment + '#page=1',
    amendment + '/', amendment.replace('https:', 'http:'),
    amendment.replace('www.', ''), amendment.replace('brussels/', 'brussels.evil.invalid/'),
    amendment.replace('www.', 'user@www.'), amendment.replace('brussels/', 'brussels:443/'),
    amendment.replace('/documents/', '/documents/../documents/'),
    amendment.replace('/projet-', '/%70rojet-'), amendment + '\n',
    COCOF_TERMS, null, {}, 'https://www.parlementfrancophone.brussels/documents/'
  ]) {
    assert.equal(classifyCocofPage(url), null);
    assert.equal(make().resolve(url).state, 'invalid_locator');
  }
});

test('syntactically valid but unreviewed link is not evidence', () => {
  const url = 'https://www.parlementfrancophone.brussels/documents/not-reviewed';
  const d = make();
  assert.equal(d.resolve(url).state, 'unreviewed_locator');
  assert.equal(d.authorize('external_page_link', url).allowed, false);
});

test('only reviewed external links are authorized; operations fail closed', () => {
  const d = make();
  assert.deepEqual(d.authorize('external_page_link', amendment),
    { allowed: true, reason: 'reviewed_external_page_link', url: amendment });
  for (const operation of ['fetch', 'retain', 'index', 'republish', 'embed', 'download_pdf', 'activate', 'unknown', null]) {
    assert.equal(d.authorize(operation, amendment).allowed, false);
  }
});

test('review expiry and future receipt handling', () => {
  assert.equal(make(undefined, { asOf: '2027-01-09' }).resolve(project).state, 'reviewed_link');
  const stale = make(undefined, { asOf: '2027-01-10' });
  assert.equal(stale.resolve(project).state, 'review_expired');
  assert.equal(stale.authorize('external_page_link', project).allowed, false);
  assert.equal(stale.coverage().expiredLocators, 4);
  assert.throws(() => make([receipt(project)], { asOf: '2026-12-09' }), TypeError);
  assert.throws(() => make(undefined, { asOf: '2026-02-30' }), TypeError);
});

test('reject source content, wrong terms, duplicate and inconsistent receipts', () => {
  for (const records of [
    [{ ...receipt(project), text: 'synthetic content' }],
    [{ ...receipt(project), termsUrl: 'https://example.invalid' }],
    [{ ...receipt(project), kind: 'collection' }],
    [{ ...receipt(project), observedOn: '2026-02-30' }],
    [receipt(project), receipt(project)]
  ]) assert.throws(() => make(records), TypeError);
});

test('caller mutation cannot change directory or returned rights state', () => {
  const r = receipt(project);
  const d = make([r]);
  r.url = amendment;
  const result = d.resolve(project);
  result.rights = 'unrestricted';
  assert.equal(d.resolve(project).rights, 'link_only');
  assert.equal(d.resolve(amendment).state, 'unreviewed_locator');
  assert.equal(d.coverage().sourceAvailability, 'not_live_checked');
});

test('authorization cannot be redirected by a forged receiver', () => {
  const { authorize } = make();
  assert.equal(authorize('external_page_link', project).allowed, true);
  assert.equal(authorize.call({ resolve: () => ({ state: 'reviewed_link', url: 'https://example.invalid' }) },
    'external_page_link', 'https://example.invalid').allowed, false);
});
