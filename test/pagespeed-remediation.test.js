import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPageSpeedRemediationPlan, evaluatePageSpeedCorrectionEligibility } from '../src/pagespeed-remediation.js';

test('turns Lighthouse opportunities into ranked recommendations for manual review', () => {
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
  assert.equal(plan.actions[0].approvalRequired, true);
  assert.equal(plan.actions[0].targetScope, 'theme_template_or_external_dependency');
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

test('explains common PageSpeed findings in plain Portuguese without exposing technical labels as the main message', () => {
  const plan = buildPageSpeedRemediationPlan({
    opportunities: [
      { id: 'uses-responsive-images', title: 'Properly size images' },
      { id: 'unused-javascript', title: 'Reduce unused JavaScript' }
    ]
  });
  assert.equal(plan.actions[0].friendlyTitle, 'Algumas imagens estão maiores do que precisam');
  assert.match(plan.actions[0].userExplanation, /tempo de carregamento/);
  assert.match(plan.actions[1].friendlyTitle, /scripts/);
  assert.match(plan.actions[1].nextStep, /anúncios/);
  assert.equal(plan.actions[0].automaticExecutionAllowed, false);
});

test('unknown findings receive a safe plain-language explanation and remain recommendation-only', () => {
  const plan = buildPageSpeedRemediationPlan({ diagnostics: [{ id: 'future-lighthouse-check', title: 'Future audit' }] });
  assert.equal(plan.actions[0].friendlyTitle, 'Encontramos um ponto que merece atenção');
  assert.match(plan.actions[0].userExplanation, /detalhe técnico/);
  assert.equal(plan.actions[0].executionMode, 'recommendation_only');
  assert.equal(plan.actions[0].automaticExecutionAllowed, false);
});


test('blocks every correction unless all explicit safety prerequisites are satisfied', () => {
  const action = {
    executionMode: 'validated_transformer',
    automaticExecutionAllowed: true,
    risk: 'low'
  };
  const blocked = evaluatePageSpeedCorrectionEligibility({ action });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.mode, 'blocked');
  assert.deepEqual(blocked.blockers, [
    'transformer_validation_missing',
    'verified_backup_required',
    'blogger_write_scope_required',
    'explicit_user_approval_required',
    'rollback_not_ready'
  ]);
  const ready = evaluatePageSpeedCorrectionEligibility({
    action,
    transformerValidated: true,
    backupVerified: true,
    bloggerWriteScope: true,
    explicitApproval: true,
    rollbackReady: true
  });
  assert.equal(ready.eligible, true);
  assert.equal(ready.mode, 'approved_execution');
  assert.deepEqual(ready.blockers, []);
});

test('does not allow recommendations or high-risk theme changes through the execution gate', () => {
  const recommendation = buildPageSpeedRemediationPlan({
    opportunities: [{ id: 'unused-javascript', title: 'Reduce unused JavaScript' }]
  }).actions[0];
  const result = evaluatePageSpeedCorrectionEligibility({
    action: recommendation,
    transformerValidated: true,
    backupVerified: true,
    bloggerWriteScope: true,
    explicitApproval: true,
    rollbackReady: true
  });
  assert.equal(result.eligible, false);
  assert.ok(result.blockers.includes('transformer_not_validated'));
  assert.ok(result.blockers.includes('action_not_allowlisted'));
  assert.ok(result.blockers.includes('risk_not_low'));
});
