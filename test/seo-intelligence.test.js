import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeoIntelligence } from '../src/seo-intelligence.js';

test('combines multiple signals for the same URL into one prioritized case', () => {
  const result = buildSeoIntelligence({
    now: Date.parse('2026-12-07T12:00:00Z'),
    onPageReport: { results: [{ url: 'https://www.example.com/post/', title: 'Post', issues: [
      { code: 'images_missing_alt', diagnosis: 'Image without alt' }
    ] }] },
    inspections: [{ url: 'https://example.com/post', coverage_state: 'Crawled - currently not indexed', inspected_at: '2026-12-06T12:00:00Z' }]
  });
  assert.equal(result.summary.pagesWithFindings, 1);
  assert.equal(result.cases[0].signalCount, 2);
  assert.equal(result.cases[0].priority, 'MEDIUM');
  assert.equal(result.cases[0].freshness, 'fresh');
});

test('does not create findings for indexed URLs', () => {
  const result = buildSeoIntelligence({
    inspections: [{ url: 'https://example.com/', coverage_state: 'Submitted and indexed' }]
  });
  assert.equal(result.summary.pagesWithFindings, 0);
});

test('flags stale Search Console evidence and requests a fresh inspection', () => {
  const result = buildSeoIntelligence({
    now: Date.parse('2026-12-07T12:00:00Z'),
    inspections: [{ url: 'https://example.com/a', coverage_state: 'Crawled - currently not indexed', inspected_at: '2026-10-01T12:00:00Z' }]
  });
  assert.equal(result.cases[0].freshness, 'stale');
  assert.equal(result.summary.requiresFreshInspection, 1);
});

test('robots block is critical and never authorizes automatic changes', () => {
  const result = buildSeoIntelligence({
    inspections: [{ url: 'https://example.com/a', robots_txt_state: 'DISALLOWED' }]
  });
  assert.equal(result.cases[0].priority, 'CRITICAL');
  assert.equal(result.cases[0].executionPolicy, 'no_change_without_preview_and_user_approval');
});

test('canonicalizes URL variants and deduplicates repeated findings', () => {
  const result = buildSeoIntelligence({
    onPageReport: { results: [
      { url: 'https://www.example.com/a/', issues: [{ code: 'long_title' }] },
      { url: 'https://example.com/a', issues: [{ code: 'short_title' }] }
    ] }
  });
  assert.equal(result.summary.pagesWithFindings, 1);
  assert.equal(result.cases[0].signalCount, 2);
});
