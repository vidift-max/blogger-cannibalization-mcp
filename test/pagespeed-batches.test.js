import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPageSpeedBatchItems } from '../src/pagespeed-batches.js';

test('builds one mobile and desktop run per unique eligible published URL', () => {
  const items = buildPageSpeedBatchItems([
    'https://www.smarttravelfinance.com/post-a',
    'https://www.smarttravelfinance.com/post-a#section',
    'https://statesidemoney.com/page-b',
    'https://example.com/not-allowed',
    'http://smarttravelfinance.com/insecure',
    '', null
  ]);
  assert.equal(items.length, 4);
  assert.deepEqual(items.map(item => item.strategy), ['mobile','desktop','mobile','desktop']);
  assert.equal(new Set(items.map(item => item.url)).size, 2);
});

test('returns an empty queue for invalid catalog input', () => {
  assert.deepEqual(buildPageSpeedBatchItems(null), []);
  assert.deepEqual(buildPageSpeedBatchItems(['https://example.com/']), []);
});

test('normalizes www and non-www pilot blog hosts consistently', async () => {
  const { normalizePageSpeedHost } = await import('../src/pagespeed-batches.js');
  assert.equal(normalizePageSpeedHost('https://www.smarttravelfinance.com/'), 'smarttravelfinance.com');
  assert.equal(normalizePageSpeedHost('https://smarttravelfinance.com/'), 'smarttravelfinance.com');
  assert.equal(normalizePageSpeedHost('https://WWW.STATESIDEMONEY.COM/'), 'statesidemoney.com');
  assert.equal(normalizePageSpeedHost('not-a-url'), '');
});

test('whole-blog audit panel is placed after the blog selection card', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../public/performance.js', import.meta.url), 'utf8');
  assert.match(source, /insertBefore\(batchPanel, result\.closest\('\.card'\)\)/);
  assert.doesNotMatch(source, /section\.card:nth-of-type\(2\)/);
});
