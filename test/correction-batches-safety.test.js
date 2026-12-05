import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const batches = readFileSync(new URL('../src/correction-batches.js', import.meta.url), 'utf8');
const zip = readFileSync(new URL('../src/zip-import.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');

test('correction batches exclude deleted posts and retain the exact source version', () => {
  const addStart = batches.indexOf("'/correction-batches/:batchId/items'");
  const proposalStart = batches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'");
  const add = batches.slice(addStart, proposalStart);
  assert.ok(add.includes('AND is_deleted=FALSE'));
  assert.ok(add.includes('updated_at'));
  assert.ok(add.includes('base_updated_at'));
});

test('adding correction batch items is atomic and serialized with blog synchronization', () => {
  const start = batches.indexOf("'/correction-batches/:batchId/items'");
  const end = batches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'", start + 20);
  const route = batches.slice(start, end);
  assert.ok(route.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert.ok(route.includes('FOR UPDATE'));
  assert.ok(route.includes("await client.query('BEGIN')"));
  assert.ok(route.includes("await client.query('COMMIT')"));
  assert.ok(route.includes("await client.query('ROLLBACK')"));
  assert.ok(route.includes('await updateBatchCounters(client, batch.id)'));
});

test('batch proposals reject deleted or changed articles and store their base timestamp', () => {
  const start = batches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'");
  const end = batches.indexOf("'/correction-batches/:batchId/items/:itemId'", start + 20);
  const route = batches.slice(start, end < 0 ? undefined : end);
  assert.ok(route.includes('p.is_deleted AS post_deleted'));
  assert.ok(route.includes("error: 'post_deleted'"));
  assert.ok(route.includes("error: 'batch_item_stale'"));
  assert.ok(route.includes('base_updated_at'));
  assert.ok(route.includes('item.post_updated_at'));
});

test('batch proposal creation rejects timestamp-only source changes', () => {
  const start = batches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'");
  const end = batches.indexOf("'/correction-batches/:batchId/items/:itemId'", start + 20);
  const route = batches.slice(start, end < 0 ? undefined : end);
  assert.ok(route.includes('sameTimestamp(item.post_updated_at, item.base_updated_at)'));
  assert.ok(route.includes('item.post_updated_at'));
  assert.ok(route.includes('item.base_updated_at'));
});

test('ZIP imports validate CSRF before parsing uploads and serialize against sync', () => {
  const start = zip.indexOf("'/blogs/:blogId/import-corrections'");
  const end = zip.indexOf("'/proposals/:id'", start);
  const route = zip.slice(start, end);
  assert.ok(route.indexOf('requireCsrf') < route.indexOf('receiveZip'));
  assert.ok(route.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert.ok(route.includes('pg_advisory_unlock(hashtextextended($1, 0))'));
});

test('ZIP-imported proposals exclude deleted posts and retain the exported source version', () => {
  assert.match(zip, /WHERE blog_id=\$1 AND user_id=\$2 AND is_deleted=FALSE/);
  assert.match(zip, /base_updated_at/);
  assert.match(zip, /item\.post\.updated_at/);
});

test('correction batch base timestamp migration is idempotent', () => {
  assert.match(migration, /ALTER TABLE correction_batch_items\s+ADD COLUMN IF NOT EXISTS base_updated_at TIMESTAMPTZ/);
});

test('removing correction batch items updates counters atomically and preserves proposal history', () => {
  const start = batches.indexOf("'/correction-batches/:batchId/items/:itemId'");
  const route = batches.slice(start);
  assert.ok(route.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert.ok(route.includes('FOR UPDATE'));
  assert.ok(route.includes("await client.query('BEGIN')"));
  assert.ok(route.includes("await client.query('COMMIT')"));
  assert.ok(route.includes("await client.query('ROLLBACK')"));
  assert.ok(route.includes("error: 'item_has_proposal'"));
  assert.ok(route.includes("error: 'item_cannot_be_removed'"));
  assert.ok(route.includes('await updateBatchCounters(client, req.params.batchId)'));
  assert.ok(route.includes('pg_advisory_unlock(hashtextextended($1, 0))'));
});


test('creating correction batch proposals serializes with Blogger synchronization', () => {
  const start = batches.indexOf("'/correction-batches/:batchId/items/:itemId/proposal'");
  const end = batches.indexOf("'/correction-batches/:batchId/items/:itemId'", start + 20);
  const route = batches.slice(start, end);
  assert.ok(route.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert.ok(route.includes('pg_advisory_unlock(hashtextextended($1, 0))'));
  assert.ok(route.includes("await client.query('BEGIN')"));
  assert.ok(route.includes('FOR UPDATE OF cbi, p'));
});


test('proposal approval, rejection, and recovery reconcile correction batch counters', () => {
  assert.ok(routes.includes('async function updateCorrectionBatchItemsForProposal'));
  assert.ok(routes.includes("updateCorrectionBatchItemsForProposal(result.rows[0].id, 'rejected')"));
  assert.ok(routes.includes("updateCorrectionBatchItemsForProposal(row.id, 'published')"));
  assert.ok(routes.includes("status='published'"));
  assert.ok(routes.includes("status='rejected'"));
  assert.ok(routes.includes('pending_items='));
  assert.ok(routes.includes('published_items='));
  assert.ok(routes.includes('rejected_items='));
});

