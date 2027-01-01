import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePageSpeedReport } from './pagespeed.js';

test('PageSpeed report exposes image audits and measured image resources', () => {
  const payload = {
    lighthouseResult: {
      finalDisplayedUrl: 'https://example.org/article',
      fetchTime: '2026-12-31T12:00:00.000Z',
      lighthouseVersion: '12',
      categories: { performance: { score: 0.9 }, accessibility: { score: 1 }, 'best-practices': { score: 1 }, seo: { score: 1 } },
      audits: {
        'uses-optimized-images': { id: 'uses-optimized-images', title: 'Optimize images', score: 0.5, details: { type: 'opportunity', items: [{ url: 'https://example.org/logo.webp', totalBytes: 40000, wastedBytes: 10000 }] } },
        'network-requests': { details: { items: [{ url: 'https://example.org/logo.webp', resourceType: 'Image', mimeType: 'image/webp', transferSize: 21000, resourceSize: 20000, networkRequestTime: 1, networkEndTime: 1.2, priority: 'High' }] } }
      }
    }
  };
  const report = normalizePageSpeedReport(payload, 'mobile', { requestedUrl: 'https://example.org/article' });
  assert.equal(report.imageDiagnostics[0].id, 'uses-optimized-images');
  assert.equal(report.imageResources[0].url, 'https://example.org/logo.webp');
  assert.equal(report.imageResources[0].transferSize, 21000);
});
