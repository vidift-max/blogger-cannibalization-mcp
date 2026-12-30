import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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
  assert.doesNotMatch(source, /https:\/\/www\.googleapis\.com\/auth\/adsense['"]/);
});

test('AdSense site and report queries remain bound to the authenticated owner blog', async () => {
  const source = await readFile(new URL('../src/adsense-observatory-oauth.js', import.meta.url), 'utf8');
  assert.match(source, /SELECT id,name,url FROM blogs WHERE id=\$1 AND user_id=\$2/);
  assert.match(source, /accounts\.sites\.list/);
  assert.match(source, /JOIN editorial_adsense_assistance_consents c/);
  assert.match(source, /siteHost!==host/);
  assert.match(source, /accounts\.reports\.generate/);
  assert.match(source, /const auth=await authForUser\(req\.user\.id\)/);
  assert.match(source, /adsense_assistance_consent_required/);
  assert.match(source, /FROM editorial_adsense_assistance_consents/);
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
  assert.match(source, /WHERE id=\$1 AND user_id=\$2/);
  assert.match(source, /monetization-learning-v1/);
  assert.match(source, /status='withdrawn'/);
  assert.match(source, /editorial_monetization_cohort_members/);
  assert.match(source, /member_count<5 THEN 'retired' ELSE 'review'/);
});
