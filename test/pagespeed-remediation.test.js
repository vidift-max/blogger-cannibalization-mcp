import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPageSpeedRemediationPlan } from '../src/pagespeed-remediation.js';

test('turns Lighthouse opportunities into ranked, approval-required proposals', () => {
  const plan = buildPageSpeedRemediationPlan({
    opportunities: [
      { id: 'unused-css-rules', title: 'Reduce unused CSS', savingsMs: 180 },
      { id: 'render-blocking-resources', title: 'Eliminate render blocking resources', savingsMs: 350 }
    ]
  });
  assert.equal(plan.summary.total, 2);
  assert.equal(plan.actions[0].id, 'render-blocking-resources');
  assert.equal(plan.actions[0].executionMode, 'recommendation_only');
  assert.equal(plan.actions[0].persistedProposal, false);
  assert.equal(plan.actions[0].reviewRequired, true);
  assert.equal(plan.actions[0].approvalRequired, false);
  assert.equal(plan.actions[0].targetScope, 'theme_template');
  assert.equal(plan.actions[0].approvalRequired, true);
  assert.equal(plan.summary.automaticExecutionAllowed, 0);
});

test('protects third-party scripts and AdSense-related resources from automatic removal', () => {
  const plan = buildPageSpeedRemediationPlan({
    diagnostics: [{ id: 'third-party-summary', title: 'Third-party code' }]
  });
  assert.equal(plan.actions[0].risk, 'third_party_review');
  assert.equal(plan.actions[0].automaticExecutionAllowed, false);
  assert.equal(plan.actions[0].targetScope, 'external_script_review');
  assert.equal(plan.protections.scriptsRemoved, false);
});

test('keeps unknown Lighthouse audits as explicit manual investigations', () => {
  const plan = buildPageSpeedRemediationPlan({ diagnostics: [{ id: 'new-audit-id', title: 'New audit' }] });
  assert.equal(plan.actions[0].risk, 'unknown');
  assert.match(plan.actions[0].action, /Investigar/);
});


test('carries bounded Lighthouse evidence into the proposal plan', () => {
  const evidence = [{ selector: '.hero img', url: 'https://cdn.example.com/hero.webp', wastedBytes: 24000 }];
  const plan = buildPageSpeedRemediationPlan({ opportunities: [{ id: 'uses-responsive-images', title: 'Properly size images', evidence }] });
  assert.deepEqual(plan.actions[0].evidence, evidence);
  assert.equal(plan.actions[0].automaticExecutionAllowed, false);
});
