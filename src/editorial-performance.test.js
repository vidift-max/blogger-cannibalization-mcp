import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSearchPerformanceRanges,
  normalizeSearchAnalyticsRows,
  compareSearchAnalyticsRows
} from './editorial-performance.js';

test('Search Console comparison uses complete equivalent periods ending yesterday', () => {
  const ranges = buildSearchPerformanceRanges(7, new Date('2026-12-29T14:00:00.000Z'));
  assert.deepEqual(ranges, {
    days: 7,
    current: { startDate: '2026-12-22', endDate: '2026-12-28' },
    previous: { startDate: '2026-12-15', endDate: '2026-12-21' }
  });
});

test('Search Console rows are normalized and invalid keys are ignored', () => {
  const rows = normalizeSearchAnalyticsRows([
    { keys: ['/credit-cards'], clicks: '12', impressions: '100', ctr: '0.12', position: '4.5' },
    { keys: [], clicks: 100 }
  ]);
  assert.deepEqual(rows, [{
    key: '/credit-cards', clicks: 12, impressions: 100, ctr: 0.12, position: 4.5
  }]);
});

test('growth comparison identifies rising and falling pages without inventing missing baselines', () => {
  const result = compareSearchAnalyticsRows(
    [
      { keys: ['/credit'], clicks: 30, impressions: 300, ctr: 0.1, position: 5 },
      { keys: ['/taxes'], clicks: 4, impressions: 12, ctr: 0.33, position: 12 }
    ],
    [
      { keys: ['/credit'], clicks: 20, impressions: 200, ctr: 0.1, position: 7 },
      { keys: ['/taxes'], clicks: 2, impressions: 10, ctr: 0.2, position: 14 }
    ]
  );
  assert.equal(result[0].trend, 'growing');
  assert.equal(result[0].clicks_change_percent, 50);
  assert.equal(result[0].position_change, 2);
  assert.equal(result[1].trend, 'insufficient_data');
  assert.equal(result[1].clicks_change_percent, 100);
  assert.equal(result[1].confidence, 'low_sample');
});
