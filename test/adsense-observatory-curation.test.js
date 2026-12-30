import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMonetizationCurationDraft } from '../src/adsense-observatory-curation.js';

function row(i, overrides = {}) {
  return {
    observation_id: 'obs-' + i,
    blog_fingerprint: 'blog-' + i,
    niche: 'finanças',
    status: 'approved_for_aggregation',
    share_anonymized: true,
    consent_active: true,
    reviewed: true,
    approval_state: 'approved',
    ad_serving_state: 'observed_impressions',
    historical_article_count: 20 + i,
    historical_count_verified: true,
    ...overrides
  };
}

test('curation drafts require five distinct, independently reviewed, consented blogs in the same niche', () => {
  assert.deepEqual(buildMonetizationCurationDraft([row(1),row(2),row(3),row(4)]),[]);
  const drafts=buildMonetizationCurationDraft([row(1),row(2),row(3),row(4),row(5)]);
  assert.equal(drafts.length,1);
  assert.equal(drafts[0].cohort.cohort_size,5);
  assert.equal(drafts[0].cohort.median_verified_historical_article_count,23);
  assert.equal(drafts[0].cohort.causal_claim,false);
  assert.equal(drafts[0].cohort.status,'draft');
});

test('pending, unreviewed, withdrawn, nonconsenting and duplicate blog records are excluded', () => {
  const rows=[
    row(1),row(2),row(3),row(4),
    row(5,{status:'pending_review'}),
    row(6,{reviewed:false}),
    row(7,{consent_active:false}),
    row(8,{status:'withdrawn'}),
    row(9,{blog_fingerprint:'blog-1'})
  ];
  assert.deepEqual(buildMonetizationCurationDraft(rows),[]);
});

test('different niches are never mixed into one monetization cohort', () => {
  const rows=[row(1),row(2),row(3),row(4),row(5,{niche:'jogos'})];
  assert.deepEqual(buildMonetizationCurationDraft(rows),[]);
});

test('public cohort summary excludes member identifiers and private financial fields', () => {
  const drafts=buildMonetizationCurationDraft([
    row(1,{revenue:123,domain:'private.example'}),
    row(2,{revenue:456,domain:'private2.example'}),
    row(3),row(4),row(5)
  ]);
  const serialized=JSON.stringify(drafts[0].cohort);
  assert.doesNotMatch(serialized,/private\\.example|revenue|obs-|blog-/);
  assert.equal(drafts[0].member_observation_ids.length,5);
});
