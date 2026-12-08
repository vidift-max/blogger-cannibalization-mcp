import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLivePageIdentity } from '../src/page-identity.js';

const catalog = {
  blogger_page_id: 'page-123',
  title: 'International Bank Comparison Tool',
  url: 'https://www.smarttravelfinance.com/p/international-bank-comparison-tool.html'
};
const live = {
  id: 'page-123',
  title: 'International Bank Comparison Tool',
  url: 'https://www.smarttravelfinance.com/p/international-bank-comparison-tool.html',
  content: '<h1>Compare banks</h1>'
};

test('accepts a live page only when ID, title and URL match the catalog', () => {
  assert.deepEqual(validateLivePageIdentity(catalog, live), {
    matches: true,
    reason: 'identity_verified'
  });
});

test('normalizes a trailing slash in the same page URL', () => {
  assert.equal(validateLivePageIdentity(
    { ...catalog, url: 'https://www.smarttravelfinance.com/' },
    { ...live, url: 'https://www.smarttravelfinance.com' }
  ).matches, true);
});

test('blocks content returned for a different Blogger page ID', () => {
  assert.equal(validateLivePageIdentity(catalog, { ...live, id: 'another-page' }).reason, 'page_id_mismatch');
});

test('blocks stale page titles and URLs', () => {
  assert.equal(validateLivePageIdentity(catalog, { ...live, title: 'Home' }).reason, 'page_title_mismatch');
  assert.equal(validateLivePageIdentity(catalog, { ...live, url: 'https://www.smarttravelfinance.com/' }).reason, 'page_url_mismatch');
});

test('blocks missing live content or page identity', () => {
  assert.equal(validateLivePageIdentity(catalog, null).reason, 'live_page_unavailable');
  assert.equal(validateLivePageIdentity(catalog, { ...live, content: undefined }).matches, false);
});
