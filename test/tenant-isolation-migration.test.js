import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../db/migrations/022_tenant_isolation_constraints.sql', import.meta.url),
  'utf8'
);
const activeBloggerMigration = await readFile(
  new URL('../db/migrations/025_active_blogger_selection.sql', import.meta.url),
  'utf8'
);

test('tenant isolation migration adds owner-scoped composite foreign keys', () => {
  for (const constraint of [
    'posts_blog_owner_fk',
    'pages_blog_owner_fk',
    'analysis_runs_blog_owner_fk',
    'post_backups_post_owner_fk',
    'page_backups_page_owner_fk',
    'correction_batches_blog_owner_fk',
    'correction_items_batch_owner_fk',
    'correction_items_post_owner_fk',
    'correction_items_proposal_owner_fk',
    'pagespeed_batches_blog_owner_fk',
    'pagespeed_items_batch_owner_fk',
    'editorial_drafts_blog_owner_fk',
    'editorial_drafts_asset_owner_fk',
    'editorial_drafts_architecture_owner_fk',
    'editorial_draft_versions_owner_fk',
    'pagespeed_reports_blog_owner_fk',
    'search_console_inspections_blog_owner_fk',
    'search_console_redirects_blog_owner_fk',
    'on_page_audit_runs_blog_owner_fk',
    'indexing_recovery_settings_blog_owner_fk',
    'sync_runs_blog_owner_fk',
    'pagespeed_items_report_owner_fk'
  ]) {
    assert.match(migration, new RegExp(constraint));
  }
});

test('correction batch item ownership is backfilled only from its batch and cross-tenant data blocks migration', () => {
  assert.match(migration, /UPDATE correction_batch_items i\s+SET user_id=b\.user_id\s+FROM correction_batches b/);
  assert.match(migration, /tenant_isolation_migration_blocked/);
  assert.match(migration, /ALTER COLUMN user_id SET NOT NULL/);
});

test('tenant constraints are validated after creation and migration never deletes content', () => {
  assert.match(migration, /NOT VALID/);
  assert.match(migration, /VALIDATE CONSTRAINT/);
  assert.doesNotMatch(migration, /\bDELETE\s+FROM\b/i);
});

test('correction batch item creation writes the authenticated owner ID', async () => {
  const route = await readFile(
    new URL('../src/correction-batches.js', import.meta.url),
    'utf8'
  );
  assert.match(route, /INSERT INTO correction_batch_items\s*\([\s\S]*?original_html,\s*user_id\s*\)/);
  assert.match(route, /post\.content_html \|\| '',\s*req\.user\.id/);
});

const mcpCredentialMigration = await readFile(
  new URL('../db/migrations/023_editorial_mcp_credentials.sql', import.meta.url),
  'utf8'
);
const plansMigration = await readFile(
  new URL('../db/migrations/024_plans_subscriptions_usage.sql', import.meta.url),
  'utf8'
);

test('MCP credentials are per-user, hashed, expiring, and revocable', () => {
  assert.match(mcpCredentialMigration, /user_id BIGINT NOT NULL REFERENCES app_users/);
  assert.match(mcpCredentialMigration, /token_hash CHAR\(64\) NOT NULL UNIQUE/);
  assert.match(mcpCredentialMigration, /expires_at TIMESTAMPTZ NOT NULL/);
  assert.match(mcpCredentialMigration, /revoked_at TIMESTAMPTZ/);
  assert.doesNotMatch(mcpCredentialMigration, /token_value TEXT|plaintext_token/i);
});

test('plan entitlements are data-driven and subscription events are idempotent', () => {
  assert.match(plansMigration, /max_blogs INTEGER NOT NULL/);
  assert.match(plansMigration, /max_mcp_credentials INTEGER NOT NULL/);
  assert.match(plansMigration, /max_monthly_mcp_requests INTEGER NOT NULL/);
  assert.match(plansMigration, /UNIQUE\(provider,provider_event_id\)/);
  assert.match(plansMigration, /UNIQUE\(user_id,metric,period_start\)/);
  assert.doesNotMatch(plansMigration, /stripe|paddle|paypal/i);
});

test('active Blogger migration defaults to no selection and permits only one active blog per user', () => {
  assert.match(activeBloggerMigration, /ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(activeBloggerMigration, /CREATE UNIQUE INDEX IF NOT EXISTS blogs_one_active_per_user_idx/);
  assert.match(activeBloggerMigration, /ON blogs\(user_id\)\s+WHERE is_active = TRUE/);
  assert.doesNotMatch(activeBloggerMigration, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(activeBloggerMigration, /SET is_active\s*=\s*TRUE/i);
});
