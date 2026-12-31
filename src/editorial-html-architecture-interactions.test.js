import test from 'node:test';
import assert from 'node:assert/strict';
import { extractEditorialArchitecture } from './editorial-html-architecture.js';

test('architecture inventory detects data-oriented interaction patterns', () => {
  const result = extractEditorialArchitecture({
    contentType: 'article',
    html: '<article><section class="economic-trend-chart"><div class="comparison-panel"></div><div class="interactive-explorer"></div><ol class="timeline-list"><li>Event</li></ol></section></article>'
  });
  assert.equal(result.inventory.has_trend, true);
  assert.equal(result.inventory.has_comparison, true);
  assert.equal(result.inventory.has_explorer, true);
  assert.equal(result.inventory.has_timeline, true);
  assert.equal(result.inventory.has_data_interactions, true);
});
