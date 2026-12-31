import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADSENSE_READONLY_SCOPE,
  detectAdCodeSignals,
  buildAnonymizedMonetizationCohort,
  buildPrivateMonetizationObservation,
  classifyAdServingEvidence,
  classifyAdsenseApproval,
  normalizeAdsenseSite
} from '../src/adsense-observatory.js';

test('AdSense connection uses the read-only scope only', () => {
  assert.equal(ADSENSE_READONLY_SCOPE, 'https://www.googleapis.com/auth/adsense.readonly');
});

test('normalizes site approval state without inventing missing fields', () => {
  assert.deepEqual(normalizeAdsenseSite({
    name: 'accounts/pub-1234567890123456/sites/example.com',
    domain: 'EXAMPLE.COM',
    state: 'READY',
    autoAdsEnabled: true
  }), {
    resource_name: 'accounts/pub-1234567890123456/sites/example.com',
    domain: 'example.com',
    state: 'READY',
    ads_txt_state: null,
    auto_ads_enabled: true
  });
  assert.equal(classifyAdsenseApproval('READY'), 'approved');
  assert.equal(classifyAdsenseApproval('NEEDS_ATTENTION'), 'restricted');
  assert.equal(classifyAdsenseApproval(''), 'unknown');
});

test('code presence is not proof that ads were rendered', () => {
  const result = classifyAdServingEvidence({
    siteState: 'READY',
    adCodeDetected: true,
    report: { available: true, impressions: 0, ad_requests: 0 }
  });
  assert.equal(result.state, 'code_detected_only');
  assert.equal(result.provesRenderedAds, false);
});

test('positive AdSense report activity is stronger evidence than code presence', () => {
  const result = classifyAdServingEvidence({
    siteState: 'READY',
    adCodeDetected: false,
    report: { available: true, impressions: 12, ad_requests: 15 }
  });
  assert.equal(result.state, 'observed_impressions');
  assert.equal(result.provesRenderedAds, true);
});

test('historical article count remains unknown without explicit evidence', () => {
  const result = buildPrivateMonetizationObservation({
    site: { state: 'READY' },
    catalog: { complete: true, article_count: 24, page_count: 6 },
    historicalArticleCount: 24
  });
  assert.equal(result.current_article_count, 24);
  assert.equal(result.historical_article_count, null);
  assert.equal(result.approval_date, null);
});

test('incomplete catalog never produces a current article count', () => {
  const result = buildPrivateMonetizationObservation({
    site: { state: 'READY' },
    catalog: { complete: false, article_count: 24, page_count: 6 }
  });
  assert.equal(result.current_article_count, null);
  assert.equal(result.current_page_count, null);
});

test('collective patterns require five distinct consented and reviewed blogs in the same niche', () => {
  const observations = Array.from({ length: 4 }, (_, i) => ({
    blog_fingerprint: 'blog-' + i,
    niche: 'finanças',
    status: 'approved_for_aggregation',
    share_anonymized: true,
    consent_active: true,
    reviewed: true,
    approval_state: 'approved',
    historical_article_count: 20 + i
  }));
  assert.deepEqual(buildAnonymizedMonetizationCohort(observations), []);
  observations.push({
    blog_fingerprint: 'blog-4',
    niche: 'finanças',
    status: 'approved_for_aggregation',
    share_anonymized: true,
    consent_active: true,
    reviewed: true,
    approval_state: 'approved',
    historical_article_count: 24
  });
  const [cohort] = buildAnonymizedMonetizationCohort(observations);
  assert.equal(cohort.cohort_size, 5);
  assert.equal(cohort.median_historical_article_count, 22);
  assert.equal(cohort.causal_claim, false);
  assert.equal('blog_fingerprint' in cohort, false);
  assert.equal('revenue' in cohort, false);
  assert.deepEqual(buildAnonymizedMonetizationCohort([
    ...observations.slice(0,4),
    {...observations[4], consent_active:false}
  ]), []);
  assert.deepEqual(buildAnonymizedMonetizationCohort([
    ...observations.slice(0,4),
    {...observations[4], reviewed:false}
  ]), []);
});

test('duplicate blog records do not inflate cohort size', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    blog_fingerprint: 'same-blog',
    niche: 'games',
    status: 'approved_for_aggregation',
    share_anonymized: true,
    approval_state: 'approved'
  }));
  assert.deepEqual(buildAnonymizedMonetizationCohort(rows), []);
});

test('ad requests without impressions are not mislabeled as ads rendered', () => {
  const result = classifyAdServingEvidence({
    siteState: 'READY',
    report: { available: true, impressions: 0, ad_requests: 8, matched_ad_requests: 3 }
  });
  assert.equal(result.state, 'ad_requests_only');
  assert.equal(result.provesRenderedAds, false);
});

test('detects AdSense tags and slots statically without treating prose mentions as ad code', () => {
  const detected = detectAdCodeSignals({documents:[{
    content_html:'<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script><ins class="adsbygoogle"></ins>'
  }]});
  assert.equal(detected.detected,true);
  assert.equal(detected.publisher_ids_omitted,true);
  const prose = detectAdCodeSignals({documents:[{content_html:'<p>O termo adsbygoogle aparece neste texto explicativo.</p>'}]});
  assert.equal(prose.detected,false);
});
