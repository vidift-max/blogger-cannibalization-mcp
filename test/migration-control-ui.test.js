import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const dashboard = read('../public/index.html');
const settings = read('../public/settings.html');
const settingsScript = read('../public/settings.js');
const route = read('../src/migration-control.js');

test('normal dashboard does not expose development database migration controls', () => {
  assert.ok(!dashboard.includes('apply-migration'));
  assert.ok(!dashboard.includes('migration-card'));
  assert.ok(!dashboard.includes('/internal/migrations/apply'));
});

test('migration action is located in settings and gated by server authorization', () => {
  assert.ok(settings.includes('id="applyMigration"'));
  assert.ok(settingsScript.includes('/internal/migrations/status'));
  assert.ok(settingsScript.includes('/internal/migrations/apply'));
  assert.ok(settingsScript.includes('window.confirm('));
  assert.ok(settingsScript.includes('x-csrf-token'));
  assert.ok(route.includes("migrationControlRouter.get('/status'"));
  assert.ok(route.includes('MIGRATION_ALLOWED_USER_ID'));
  assert.ok(route.includes('proposalLifecycleReady'));
  assert.ok(route.includes('ga4_pageviews_ready'));
  assert.ok(settingsScript.includes('data.ga4PageviewsReady'));
  assert.ok(route.includes('proposal_backup_integrity_ready'));
  assert.ok(route.includes('proposalBackupIntegrityReady'));
  assert.ok(settingsScript.includes('data.proposalBackupIntegrityReady'));
  assert.ok(route.includes('014_pagespeed_batches.sql'));
  assert.ok(route.includes('pagespeedBatchesReady'));
  assert.ok(settingsScript.includes('data.pagespeedBatchesReady'));
  assert.ok(settingsScript.includes('014_pagespeed_batches.sql'));
  assert.ok(settings.includes('Backups antigos permanecem como não verificados'));
  assert.ok(settings.includes('não calcula hashes retroativos'));
});

test('migration status endpoint does not disclose details to unauthorized users', () => {
  const unauthorizedBranch = route.indexOf("return res.json({ authorized: false, proposalLifecycleReady: null });");
  const databaseQuery = route.indexOf("SELECT pg_get_constraintdef");
  assert.ok(unauthorizedBranch > 0);
  assert.ok(databaseQuery > unauthorizedBranch);
});
