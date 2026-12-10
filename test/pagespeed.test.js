import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePageSpeedUrl, normalizePageSpeedReport } from '../src/pagespeed.js';

test('PageSpeed accepts HTTPS public URLs from the authenticated customer's own catalog', () => {
  assert.equal(normalizePageSpeedUrl('https://www.smarttravelfinance.com/post'), 'https://www.smarttravelfinance.com/post');
  assert.equal(normalizePageSpeedUrl('http://smarttravelfinance.com/post'), null);
  assert.equal(normalizePageSpeedUrl('https://example.com/'), 'https://example.com/');
  assert.equal(normalizePageSpeedUrl('https://localhost/'), null);
  assert.equal(normalizePageSpeedUrl('https://127.0.0.1/'), null);
  assert.equal(normalizePageSpeedUrl('https://user:pass@example.com/'), null);
  assert.equal(normalizePageSpeedUrl('file:///etc/passwd'), null);
});

test('normalizes Lighthouse scores, metrics, opportunities and diagnostics', () => {
  const report = normalizePageSpeedReport({
    lighthouseResult: {
      finalDisplayedUrl: 'https://smarttravelfinance.com/post',
      lighthouseVersion: '12.0',
      categories: { performance: { score: 0.81 }, seo: { score: 1 } },
      audits: {
        'largest-contentful-paint': { title: 'Largest Contentful Paint', displayValue: '2.8 s', numericValue: 2800, score: 0.7 },
        'unused-css': { id: 'unused-css', title: 'Reduce unused CSS', score: 0.5, details: { type: 'opportunity', overallSavingsMs: 200, overallSavingsBytes: 1200, items: [{ url: 'https://cdn.example.com/site.css', wastedBytes: 1200, totalBytes: 4000, node: { selector: '.unused-widget', snippet: '<div class="unused-widget">' } }] } },
        'image-alt': { id: 'image-alt', title: 'Image elements have alt attributes', score: 0, details: { type: 'table' } }
      }
    },
    loadingExperience: { overall_category: 'AVERAGE', metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2400, category: 'AVERAGE', distributions: [{ min: 0, max: 2500, proportion: 0.75 }] } } }
  }, 'mobile');
  assert.equal(report.categories.performance, 81);
  assert.equal(report.metrics['largest-contentful-paint'].numericValue, 2800);
  assert.equal(report.fieldData.overallCategory, 'AVERAGE');
  assert.equal(report.fieldData.metrics.LARGEST_CONTENTFUL_PAINT_MS.percentile, 2400);
  assert.equal(report.fieldData.metrics.LARGEST_CONTENTFUL_PAINT_MS.unit, 'ms');
  assert.equal(report.opportunities[0].id, 'unused-css');
  assert.equal(report.opportunities[0].evidence[0].selector, '.unused-widget');
  assert.equal(report.opportunities[0].evidence[0].wastedBytes, 1200);
  assert.ok(report.diagnostics.some(item => item.id === 'image-alt'));
  assert.equal(report.strategy, 'mobile');
});

test('rejects incomplete Lighthouse responses', () => {
  assert.throws(() => normalizePageSpeedReport({}), /pagespeed_report_incomplete/);
});
