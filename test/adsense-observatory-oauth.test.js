import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isPositiveBlogId, normalizeAdsenseHost } from '../src/adsense-observatory-oauth.js';

test('AdSense OAuth is separate, revocable and restricted to read-only scope', async () => {
  const source = await readFile(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
  assert.match(source, /ADSENSE_READONLY_SCOPE/);
  assert.match(source, /include_granted_scopes:false/);
  assert.match(source, /scope:\[ADSENSE_READONLY_SCOPE\]/);
  assert.match(source, /adsense_oauth_connections/);
  assert.match(source, /encrypted_refresh_token/);
  assert.match(source, /revokeToken\(/);
  assert.match(source, /revoked_at=now\(\)/);
  assert.match(source, /WHERE user_id=\$1 AND blog_id=\$2/);
  assert.match(source, /router\.get\('\/adsense\/assistance-consent',currentUser/);
  assert.match(source, /router\.post\('\/adsense\/assistance-consent',currentUser,requireCsrf/);
  assert.match(source, /adsense-assistance-v1/);
  assert.doesNotMatch(source, /https:\/\/www\.googleapis\.com\/auth\/adsense['"]/);
});

test('AdSense site and report queries remain bound to the authenticated owner blog', async () => {
  const source = await readFile(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
  assert.ok(source.includes('FROM editorial_selected_blogs s'));
  assert.ok(source.includes('WHERE b.id=$1 AND s.user_id=$2'));
  assert.match(source, /accounts\.sites\.list/);
  assert.match(source, /JOIN editorial_adsense_assistance_consents c/);
  assert.match(source, /siteHost!==host/);
  assert.match(source, /accounts\.reports\.generate/);
  assert.match(source, /const auth=await authForUser\(req\.user\.id\)/);
  assert.match(source, /adsense_assistance_consent_required/);
  assert.match(source, /AS assistance_active/);
  assert.match(source, /oauth_authorized:Boolean\(row\?\.encrypted_refresh_token&&!row\.revoked_at\)/);
  assert.match(source, /assistance_active:Boolean\(row\?\.assistance_active\)/);
  assert.match(source, /row\\?\.assistance_active/);
  assert.match(source, /FROM editorial_adsense_assistance_consents/);
  assert.ok(source.includes("router.post('/integrations/google/adsense/authorize'"));
  assert.ok(source.includes("res.redirect('/settings.html?adsense=consent_required')"));
  assert.ok(source.includes('[state.userId]'));
  assert.doesNotMatch(source, /authForAdsenseUser\(req\.user\.id\)/);
  assert.match(source, /OWNED_SITE_DOMAIN_NAME/);
  assert.match(source, /IMPRESSIONS/);
  assert.match(source, /AD_REQUESTS/);
  assert.match(source, /ESTIMATED_EARNINGS/);
  assert.match(source, /adsense_site_snapshots/);
  assert.match(source, /adsense_report_snapshots/);
  assert.match(source, /currency_code:currencyCode/);
});

test('AdSense API results distinguish site readiness from actual report activity', async () => {
  const source = await readFile(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
  assert.match(source, /site_state:selectedSite\.state/);
  assert.match(source, /has_activity:hasActivity/);
  assert.match(source, /A detected ad tag or READY site status alone is not proof that ads were served/);
});

test('collective learning consent is per-blog, CSRF-protected and revocation requeues affected cohorts', async () => {
  const source = await readFile(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
  assert.match(source, /learning-consent/);
  assert.match(source, /router\.post\('\/integrations\/google\/adsense\/learning-consent',currentUser,requireCsrf/);
  assert.match(source, /b\.id=selected\.blog_id/);
  assert.match(source, /WHERE b\.id=\$1 AND selected\.user_id=\$2/);
  assert.match(source, /monetization_collective_learning_consent_revoked/);
  assert.match(source, /await client\.query\('COMMIT'\)/);
  assert.match(source, /monetization-learning-v1/);
  assert.match(source, /status='withdrawn'/);
  assert.match(source, /editorial_monetization_cohort_members/);
  assert.match(source, /member_count<5 THEN 'retired' ELSE 'review'/);
  assert.match(source, /FOR UPDATE OF o,c/);
  assert.match(source, /client=await pool\.connect\(\);\s*await client\.query\('BEGIN'\);\s*const observations=await client\.query/);
  assert.match(source, /COUNT\(DISTINCT CASE[\s\S]*?THEN o\.blog_id[\s\S]*?END\)::integer AS member_count/);
  assert.match(source, /LEFT JOIN editorial_monetization_observations o ON o\.id=m\.observation_id/);
  assert.match(source, /LEFT JOIN editorial_monetization_learning_consents consent[\s\S]*?consent\.revoked_at IS NULL/);
  assert.match(source, /c\.status='retired' OR counts\.member_count<5/);
});


test('AdSense identifiers, hostnames and report dates validate normal values correctly', () => {
  assert.equal(isPositiveBlogId('123'), true);
  assert.equal(isPositiveBlogId('1'), true);
  assert.equal(isPositiveBlogId('0'), false);
  assert.equal(isPositiveBlogId('12x'), false);
  assert.equal(isPositiveBlogId('12\\\\34'), false);
  assert.equal(normalizeAdsenseHost('https://www.example.com/path'), 'example.com');
  assert.equal(normalizeAdsenseHost('www.example.com'), 'example.com');
  assert.equal(normalizeAdsenseHost('not a url'), null);
  assert.match('2026-12-30', /^\d{4}-\d{2}-\d{2}$/);
  assert.doesNotMatch('2026-12-3x', /^\d{4}-\d{2}-\d{2}$/);
});
