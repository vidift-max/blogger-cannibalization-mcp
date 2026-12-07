import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRemediationPlan } from '../src/indexing-remediation.js';

test('remediation plan separates diagnostics from publication changes requiring approval', () => {
  const plan = buildRemediationPlan({
    onPageReport: { results: [{ url: 'https://example.com/post', title: 'Example', contentType: 'article', issues: [
      { code: 'images_missing_alt', diagnosis: 'Image without alt' },
      { code: 'empty_content', diagnosis: 'Empty content' }
    ] }] }
  });
  assert.equal(plan.summary.total, 2);
  assert.equal(plan.summary.automaticDiagnostics, 1);
  assert.equal(plan.summary.approvalRequired, 1);
  assert.equal(plan.mode, 'plan_only');
  assert.equal(plan.summary.noMutation, true);
});

test('remediation plan classifies robots blocks and canonical conflicts as approval-required', () => {
  const plan = buildRemediationPlan({ inspections: [
    { url: 'https://example.com/a', robots_txt_state: 'DISALLOWED' },
    { url: 'https://example.com/b', coverage_state: 'URL is not indexed', google_canonical: 'https://example.com/b/', user_canonical: 'https://example.com/b' }
  ] });
  assert.deepEqual(plan.actions.map(item => item.mode), ['approval_required', 'approval_required']);
});

test('indexed URLs do not create unnecessary remediation actions', () => {
  const plan = buildRemediationPlan({ inspections: [
    { url: 'https://example.com/a', coverage_state: 'Submitted and indexed' }
  ] });
  assert.equal(plan.summary.total, 0);
});

test('crawled but not indexed URLs are never marked as auto-fixable', () => {
  const plan = buildRemediationPlan({ inspections: [
    { url: 'https://example.com/a', coverage_state: 'Crawled - currently not indexed' }
  ] });
  assert.equal(plan.actions[0].mode, 'approval_required');
});
