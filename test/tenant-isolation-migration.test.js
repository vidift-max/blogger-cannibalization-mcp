import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(
  new URL('../db/migrations/022_tenant_isolation_constraints.sql', import.meta.url),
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
    'editorial_draft_versions_owner_fk'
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
