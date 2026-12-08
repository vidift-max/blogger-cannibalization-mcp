import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBloggerPageViews } from './blogger-pageviews.js';

test('normalizes the three native Blogger pageview ranges', () => {
  assert.deepEqual(normalizeBloggerPageViews({
    counts: [
      { timeRange: '7DAYS', count: '17' },
      { timeRange: '30DAYS', count: '91' },
      { timeRange: 'all', count: '1200' }
    ]
  }), {
    sevenDays: 17,
    thirtyDays: 91,
    allTime: 1200
  });
});

test('keeps unavailable ranges null instead of inventing zeroes', () => {
  assert.deepEqual(normalizeBloggerPageViews({
    counts: [{ timeRange: '7DAYS', count: '0' }]
  }), {
    sevenDays: 0,
    thirtyDays: null,
    allTime: null
  });
});

test('ignores malformed, negative, unsafe and unknown values', () => {
  assert.deepEqual(normalizeBloggerPageViews({
    counts: [
      { timeRange: '7DAYS', count: '-1' },
      { timeRange: '30DAYS', count: 'not-a-number' },
      { timeRange: 'all', count: '9007199254740992' },
      { timeRange: '90DAYS', count: '8' }
    ]
  }), {
    sevenDays: null,
    thirtyDays: null,
    allTime: null
  });
});

test('handles missing resource data safely', () => {
  assert.deepEqual(normalizeBloggerPageViews(null), {
    sevenDays: null,
    thirtyDays: null,
    allTime: null
  });
});


test('normalizes the canonical response enum values returned by Blogger', () => {
  assert.deepEqual(normalizeBloggerPageViews({
    counts: [
      { timeRange: 'SEVEN_DAYS', count: '23' },
      { timeRange: 'THIRTY_DAYS', count: '104' },
      { timeRange: 'ALL_TIME', count: '2310' }
    ]
  }), {
    sevenDays: 23,
    thirtyDays: 104,
    allTime: 2310
  });
});
