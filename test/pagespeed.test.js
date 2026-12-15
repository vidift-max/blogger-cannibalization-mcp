import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePageSpeedUrl, normalizePageSpeedReport } from '../src/pagespeed.js';

test('PageSpeed accepts HTTPS blog URLs while rejecting insecure and invalid schemes', () => {
  assert.equal(normalizePageSpeedUrl('https://www.smarttravelfinance.com/post'), 'https://www.smarttravelfinance.com/post');
  assert.equal(normalizePageSpeedUrl('http://smarttravelfinance.com/post'), null);
  assert.equal(normalizePageSpeedUrl('https://example.com/'), 'https://example.com/');
  assert.equal(normalizePageSpeedUrl('https://new-customer-blog.net/post'), 'https://new-customer-blog.net/post');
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

test('records the requested URL and exact PageSpeed audit configuration', () => {
  const report = normalizePageSpeedReport({
    lighthouseResult: {
      finalDisplayedUrl: 'https://customer.example/final',
      lighthouseVersion: '12.2.0',
      categories: { performance: { score: 1 } },
      audits: {}
    }
  }, 'desktop', { requestedUrl: 'https://customer.example/requested' });
  assert.equal(report.requestedUrl, 'https://customer.example/requested');
  assert.deepEqual(report.configuration, {
    apiVersion: 'v5',
    strategy: 'desktop',
    categories: ['performance', 'accessibility', 'best-practices', 'seo']
  });
  assert.equal(report.lighthouseVersion, '12.2.0');
  assert.ok(report.requestedAt);
});

test('rejects incomplete Lighthouse responses', () => {
  assert.throws(() => normalizePageSpeedReport({}), /pagespeed_report_incomplete/);
});
