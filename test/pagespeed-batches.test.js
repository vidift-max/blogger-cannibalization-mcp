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
