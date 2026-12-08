import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCorrectionFinding } from '../src/correction-classifier.js';

test('blocks indexing and URL changes from automatic remediation', () => {
  for (const code of ['robots_block', 'canonical_mismatch', 'not_found_or_soft_404', 'crawled_not_indexed']) {
    const result = classifyCorrectionFinding({ code });
    assert.equal(result.classification, 'blocked');
    assert.equal(result.automatic, false);
  }
});

test('requires editorial review for title, content and duplicate findings', () => {
  for (const code of ['missing_title', 'thin_content', 'duplicate_content']) {
    const result = classifyCorrectionFinding({ code });
    assert.equal(result.classification, 'review_required');
    assert.equal(result.automatic, false);
  }
});

test('requires technical review for PageSpeed until a verified transformation exists', () => {
  const result = classifyCorrectionFinding({ code: 'pagespeed:unused-javascript', area: 'Desempenho' });
  assert.equal(result.classification, 'review_required');
  assert.equal(result.automatic, false);
});

test('fails closed for unknown findings', () => {
  const result = classifyCorrectionFinding({ code: 'unknown-future-rule' });
  assert.equal(result.classification, 'review_required');
  assert.equal(result.automatic, false);
});
