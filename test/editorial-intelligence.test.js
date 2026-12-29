import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessEditorialInventory,
  buildEditorialIntelligenceDelivery,
  validateIntelligenceMode
} from '../src/editorial-intelligence.js';

const completeInventory = {
  catalog: { complete: true, fresh: true, expected_documents: 12, scanned_documents: 12 },
  theme: { available: true, complete: true },
  scripts: { available: true, complete: true }
};

const sharedKnowledge = [
  {
    id: 'policy-1', status: 'approved', visibility: 'shared_anonymized',
    kind: 'official_rule', title: 'Official policy', summary: 'Use original useful content.',
    niches: ['finance'], evidence: {
      source_label: 'Google', source_url: 'https://support.google.com/adsense/answer/48182',
      verified_at: '2026-12-20', confidence: 'high'
    }
  },
  {
    id: 'js-1', status: 'approved', visibility: 'shared_anonymized',
    kind: 'best_practice', advanced_only: true,
    title: 'Lightweight calculator pattern', summary: 'Use a small accessible calculator only when it adds unique reader value.',
    niches: ['finance'], guidance: 'Avoid duplicate calculator intent.',
    asset: {
      type: 'javascript_pattern', purpose: 'Calculate loan estimates',
      license: 'Original project code', license_class: 'original',
      reuse_authorized: true, code_review_status: 'approved', security_review_status: 'approved',
      performance_review_status: 'approved', license_review_status: 'approved',
      performance_budget_kb: 8, compatibility: ['mobile', 'tablet', 'desktop'],
      code: 'function calculatePayment(principal, rate, months) { return principal * rate / (1 - Math.pow(1 + rate, -months)); }'
    }
  },
  {
    id: 'private-1', status: 'approved', visibility: 'private',
    kind: 'observed_pattern', title: 'Private account data', summary: 'Never expose this.',
    user_id: 'user-123'
  },
  {
    id: 'pending-1', status: 'pending', visibility: 'shared_anonymized',
    kind: 'hypothesis', title: 'Unverified', summary: 'Not ready.'
  }
];

test('inventory blocks JavaScript unless catalog, theme and existing scripts are complete', () => {
  const ready = assessEditorialInventory(completeInventory);
  assert.equal(ready.javascript_analysis_ready, true);
  const blocked = assessEditorialInventory({
    ...completeInventory,
    scripts: { available: true, complete: false }
  });
  assert.equal(blocked.javascript_analysis_ready, false);
  assert.ok(blocked.blockers.includes('complete_existing_script_inventory_required'));
});

test('standard mode sends baseline approved knowledge but excludes advanced-only JavaScript', () => {
  const result = buildEditorialIntelligenceDelivery({
    mode: 'standard', contentType: 'article', niche: 'finance',
    ...completeInventory, knowledge: sharedKnowledge
  });
  assert.equal(result.mode, 'standard');
  assert.equal(result.javascript_recommendations_allowed, false);
  assert.deepEqual(result.knowledge.map(item => item.id), ['policy-1']);
  assert.equal(result.publication_authorized, false);
});

test('advanced mode includes approved reusable JavaScript only after full inventory checks', () => {
  const result = buildEditorialIntelligenceDelivery({
    mode: 'advanced', contentType: 'article', niche: 'finance',
    ...completeInventory, knowledge: sharedKnowledge
  });
  assert.equal(result.javascript_recommendations_allowed, true);
  const script = result.knowledge.find(item => item.id === 'js-1');
  assert.ok(script);
  assert.equal(script.asset.reuse_authorized, true);
  assert.match(script.asset.code, /calculatePayment/);
});

test('advanced mode with incomplete theme or script inventory cannot recommend insertion', () => {
  const result = buildEditorialIntelligenceDelivery({
    mode: 'advanced', contentType: 'page', niche: 'finance',
    catalog: completeInventory.catalog,
    theme: { available: false, complete: false },
    scripts: completeInventory.scripts,
    knowledge: sharedKnowledge
  });
  assert.equal(result.javascript_recommendations_allowed, false);
  assert.match(result.prompt_for_chatgpt_or_claude, /insertion is blocked/i);
});

test('code without reuse permission or with unsafe constructs is never transmitted', () => {
  const unsafe = [{
    ...sharedKnowledge[1],
    asset: { ...sharedKnowledge[1].asset, code: 'eval(userInput)' }
  }];
  const result = buildEditorialIntelligenceDelivery({
    mode: 'advanced', contentType: 'article', niche: 'finance',
    ...completeInventory, knowledge: unsafe
  });
  const asset = result.knowledge[0].asset;
  assert.equal(asset.code, null);
  assert.equal(asset.reuse_authorized, false);
});

test('reusable JavaScript requires independent code, security, performance and license approvals', () => {
  for (const missing of ['security_review_status','performance_review_status','license_review_status']) {
    const asset = { ...sharedKnowledge[1].asset, [missing]: 'pending' };
    const result = buildEditorialIntelligenceDelivery({
      mode: 'advanced', contentType: 'article', niche: 'finance',
      ...completeInventory,
      knowledge: [{ ...sharedKnowledge[1], asset }]
    });
    assert.equal(result.knowledge[0].asset.code, null, missing);
    assert.equal(result.knowledge[0].asset.reuse_authorized, false, missing);
  }
});

test('private, pending and cross-niche knowledge are excluded', () => {
  const result = buildEditorialIntelligenceDelivery({
    mode: 'advanced', contentType: 'article', niche: 'games',
    ...completeInventory, knowledge: sharedKnowledge
  });
  assert.deepEqual(result.knowledge, []);
});

test('official policy knowledge without a source and verification date is excluded', () => {
  const result = buildEditorialIntelligenceDelivery({
    mode: 'standard', contentType: 'article', niche: 'finance',
    ...completeInventory,
    knowledge: [{
      ...sharedKnowledge[0],
      evidence: { confidence: 'high' }
    }]
  });
  assert.deepEqual(result.knowledge, []);
});

test('rejects unknown modes and content types', () => {
  assert.equal(validateIntelligenceMode('advanced'), 'advanced');
  assert.equal(validateIntelligenceMode('normal'), null);
  assert.throws(() => buildEditorialIntelligenceDelivery({ mode: 'automatic' }), /invalid_intelligence_mode/);
  assert.throws(() => buildEditorialIntelligenceDelivery({ mode: 'standard', contentType: 'post' }), /invalid_content_type/);
});
