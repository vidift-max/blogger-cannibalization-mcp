import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isEditorialIntelligenceAdmin } from '../src/editorial-intelligence-admin-auth.js';

test('collective monetization admin access requires an explicit server allowlist', () => {
  assert.equal(isEditorialIntelligenceAdmin('321850959','321850959'),true);
  assert.equal(isEditorialIntelligenceAdmin('321850959',undefined),false);
  assert.equal(isEditorialIntelligenceAdmin('321850958','321850959'),false);
});

test('admin review endpoints require authentication, CSRF on writes and explicit admin identity', async () => {
  const source=await readFile(new URL('../src/adsense-observatory-oauth.js',import.meta.url),'utf8');
  assert.match(source,/EDITORIAL_INTELLIGENCE_ADMIN_USER_IDS/);
  assert.match(source,/requireEditorialIntelligenceAdmin/);
  assert.match(source,/requireCsrf,requireEditorialIntelligenceAdmin/);
  assert.match(source,/o\.status='pending_review'/);
  assert.match(source,/c\.revoked_at IS NULL/);
  assert.match(source,/approved_for_aggregation/);
  assert.match(source,/monetization_observation_rejected/);
  assert.match(source,/reason\.length<8/);
  assert.match(source,/await client\.query\('BEGIN'\)/);
  assert.match(source,/INSERT INTO audit_events\(user_id,event_type,details\)/);
  assert.match(source,/await client\.query\('COMMIT'\)/);
});

test('admin review queue does not select tenant or account identifiers', async () => {
  const source=await readFile(new URL('../src/adsense-observatory-oauth.js',import.meta.url),'utf8');
  const start=source.indexOf("router.get('/admin/monetization/observations'");
  const end=source.indexOf("router.post('/admin/monetization/observations/:id/review'",start);
  const query=source.slice(start,end);
  assert.ok(start>=0&&end>start);
  const selectedColumns=query.match(/SELECT([\s\S]*?)FROM editorial_monetization_observations/i)?.[1]||'';
  assert.doesNotMatch(selectedColumns,/user_id|blog_id|domain|publisher_id|account_id/i);
});

test('admin review queue excludes raw user-supplied evidence text and source URLs', async () => {
  const source=await readFile(new URL('../src/adsense-observatory-oauth.js',import.meta.url),'utf8');
  const start=source.indexOf("router.get('/admin/monetization/observations'");
  const end=source.indexOf("router.post('/admin/monetization/observations/:id/review'",start);
  const query=source.slice(start,end);
  assert.ok(start>=0&&end>start);
  assert.match(query,/evidence_confidence/);
  assert.match(query,/evidence_observed_at/);
  assert.doesNotMatch(query,/o\.evidence\s*,|historical_count_evidence|source_url|->>'note'/);
});

test('cohort curation is admin-only, consent-gated, anonymized and requires five distinct blogs', async () => {
  const source=await readFile(new URL('../src/adsense-observatory-oauth.js',import.meta.url),'utf8');
  const start=source.indexOf("router.post('/admin/monetization/cohorts/draft'");
  const end=source.indexOf("router.get('/admin/monetization/cohorts'",start);
  assert.ok(start>=0&&end>start);
  const route=source.slice(start,end);
  assert.match(route,/requireCsrf,requireEditorialIntelligenceAdmin/);
  assert.match(route,/approved_for_aggregation/);
  assert.match(route,/c\.revoked_at IS NULL/);
  assert.match(route,/createHmac\('sha256'/);
  assert.match(route,/buildMonetizationCurationDraft/);
  assert.match(route,/editorial_monetization_cohort_members/);
  assert.match(route,/monetization_cohort_drafts_created/);
  assert.doesNotMatch(route,/source_url|historical_count_evidence/);
});

test('cohort approval is separately reviewed and records reviewer and audit event', async () => {
  const source=await readFile(new URL('../src/adsense-observatory-oauth.js',import.meta.url),'utf8');
  const start=source.indexOf("router.post('/admin/monetization/cohorts/:id/review'");
  const end=source.indexOf("  return router;",start);
  assert.ok(start>=0&&end>start);
  const route=source.slice(start,end);
  assert.match(route,/requireCsrf,requireEditorialIntelligenceAdmin/);
  assert.match(route,/COUNT\(DISTINCT o\.blog_id\)/);
  assert.match(route,/consent\.revoked_at IS NULL/);
  assert.match(route,/reviewed_by=\$3/);
  assert.match(route,/monetization_cohort_approved/);
  assert.match(route,/await client\.query\('COMMIT'\)/);
});
