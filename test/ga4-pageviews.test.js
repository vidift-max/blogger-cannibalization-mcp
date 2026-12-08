import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGa4Url,
  ga4PageviewKey,
  mapGa4PageviewRows,
  pageviewCountForUrl,
  pageviewCountForUrlWithHostCoverage
} from '../src/ga4-pageviews.js';

test('normalizes a Blogger URL to host and path without query or trailing slash', () => {
  assert.deepEqual(
    normalizeGa4Url('https://Example.Blogspot.com/2026/12/story.html?m=1#top'),
    { hostName: 'example.blogspot.com', pagePath: '/2026/12/story.html' }
  );
});

test('rejects invalid URLs and non-http schemes', () => {
  assert.equal(normalizeGa4Url('not a URL'), null);
  assert.equal(normalizeGa4Url('javascript:alert(1)'), null);
});

test('maps GA4 hostName and pagePath dimensions to numeric screenPageViews', () => {
  const rows = [{
    dimensionValues: [{ value: 'example.blogspot.com' }, { value: '/article.html' }],
    metricValues: [{ value: '1234' }]
  }];
  const counts = mapGa4PageviewRows(rows);
  assert.equal(counts.get(ga4PageviewKey('example.blogspot.com', '/article.html')), 1234);
  assert.equal(pageviewCountForUrl('https://example.blogspot.com/article.html', counts), 1234);
  assert.equal(pageviewCountForUrl('https://example.blogspot.com/article.html/', counts), 1234);
});

test('does not invent counts for missing rows or invalid metric values', () => {
  const counts = mapGa4PageviewRows([
    { dimensionValues: [{ value: 'example.com' }, { value: '/bad' }], metricValues: [{ value: 'NaN' }] }
  ]);
  assert.equal(pageviewCountForUrl('https://example.com/missing', counts), null);
  assert.equal(pageviewCountForUrl('https://example.com/bad', counts), null);
});


test('classifies missing GA4 paths as zero only when the same host is present', () => {
  const counts = mapGa4PageviewRows([
    { dimensionValues: [{ value: 'example.com' }, { value: '/visited.html' }], metricValues: [{ value: '12' }] }
  ]);
  const hosts = new Set(['example.com']);
  assert.equal(pageviewCountForUrlWithHostCoverage('https://example.com/visited.html', counts, hosts), 12);
  assert.equal(pageviewCountForUrlWithHostCoverage('https://example.com/no-views.html', counts, hosts), 0);
  assert.equal(pageviewCountForUrlWithHostCoverage('https://other.example/no-data.html', counts, hosts), null);
  assert.equal(pageviewCountForUrlWithHostCoverage('', counts, hosts), null);
});
