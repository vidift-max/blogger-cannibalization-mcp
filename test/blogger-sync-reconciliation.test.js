import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('Blogger sync tracks remote deletion without deleting local post rows or backup references', () => {
  assert.match(migration, /is_deleted BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE/);
  const syncStart = routes.indexOf("'/blogs/:blogId/sync'");
  const syncEnd = routes.indexOf("'/blogs/:blogId/analyze'", syncStart);
  const sync = routes.slice(syncStart, syncEnd);
  assert.ok(sync.includes('SET is_deleted=TRUE'));
  assert.ok(sync.includes('is_deleted=FALSE'));
  assert.ok(sync.includes("await client.query('BEGIN')"));
  assert.ok(sync.includes("await client.query('COMMIT')"));
  assert.ok(sync.includes("await client.query('ROLLBACK')"));
  assert.ok(!sync.includes('DELETE FROM posts'));
});

test('Blogger sync persists a complete pages snapshot beside posts without deleting page history', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS blogger_pages/);
  assert.match(migration, /UNIQUE\(user_id, blog_id, blogger_page_id\)/);
  const syncStart = routes.indexOf("'/blogs/:blogId/sync'");
  const syncEnd = routes.indexOf("'/blogs/:blogId/analyze'", syncStart);
  const sync = routes.slice(syncStart, syncEnd);
  assert.match(sync, /listPages\(auth,\s*owned\.rows\[0\]\.blogger_blog_id\)/);
  assert.match(sync, /UPDATE blogger_pages\s+SET is_deleted=TRUE/);
  assert.match(sync, /INSERT INTO blogger_pages/);
  assert.match(sync, /is_deleted=FALSE/);
  assert.match(sync, /pages: pages\.length/);
  assert.ok(sync.includes("await client.query('BEGIN')"));
  assert.ok(sync.includes("await client.query('COMMIT')"));
  assert.ok(sync.includes("await client.query('ROLLBACK')"));
  assert.ok(!sync.includes('DELETE FROM blogger_pages'));
});

test('shared inventory reads only the last successfully synchronized local snapshot', () => {
  const start = routes.indexOf("'/blogs/:blogId/share-feed'");
  const end = routes.indexOf("'/blogs/:blogId/sync'", start);
  const feed = routes.slice(start, end);
  assert.match(feed, /FROM posts/);
  assert.match(feed, /FROM blogger_pages/);
  assert.match(feed, /is_deleted=FALSE/);
  assert.doesNotMatch(feed, /listPosts\(|listPages\(/);
});

test('SEO analysis excludes posts that disappeared from the live Blogger inventory', () => {
  const start = routes.indexOf("'/blogs/:blogId/analyze'");
  const end = routes.indexOf("'/blogs/:blogId/download-all'", start);
  const analyze = routes.slice(start, end);
  assert.match(analyze, /p\.is_deleted=FALSE/);
});

test('article export excludes remotely deleted posts while preserving their backup history', () => {
  const start = routes.indexOf("'/blogs/:blogId/download-all'");
  const end = routes.indexOf("'/blogs/:blogId/", start + 10);
  const download = routes.slice(start, end < 0 ? undefined : end);
  assert.match(download, /is_deleted=FALSE/);
  assert.ok(migration.includes('REFERENCES posts(id) ON DELETE CASCADE'));
});

test('removed Blogger posts cannot receive new edit proposals', () => {
  const start = routes.indexOf("'/posts/:postId/proposals'");
  const end = routes.indexOf("'/proposals/recalculate-counts'", start);
  const createProposal = routes.slice(start, end);
  assert.match(createProposal, /AND is_deleted=FALSE/);
});
test('removed Blogger posts cannot be approved or restored from old proposals', () => {
  const approveStart = routes.indexOf("'/proposals/:id/approve'");
  const restoreStart = routes.indexOf("'/proposals/:id/restore'");
  const approve = routes.slice(approveStart, restoreStart);
  const restore = routes.slice(restoreStart, routes.indexOf("'/posts/:postId/proposals'", restoreStart));
  assert.ok(approve.includes('AND p.is_deleted=FALSE'));
  assert.ok(restore.includes('AND p.is_deleted=FALSE'));
});

test('proposal inventory and detail expose deleted-post state without hiding rejection history', () => {
  const inventoryStart = routes.indexOf("'/proposals'");
  const detailStart = routes.indexOf("'/proposals/:id'");
  const rejectStart = routes.indexOf("'/proposals/:id/reject'");
  const inventory = routes.slice(inventoryStart, detailStart);
  const detail = routes.slice(detailStart, rejectStart);
  assert.ok(inventory.includes('p.is_deleted AS post_deleted'));
  assert.ok(detail.includes('p.is_deleted AS post_deleted'));
  assert.ok(!inventory.includes('p.is_deleted=FALSE'));
});
test('local article cache updates after apply or restore never clear a deletion tombstone', () => {
  const applyStart = routes.indexOf("'/proposals/:id/approve'");
  const restoreStart = routes.indexOf("'/proposals/:id/restore'");
  const apply = routes.slice(applyStart, restoreStart);
  const restore = routes.slice(restoreStart);
  assert.ok(apply.includes('AND is_deleted=FALSE'));
  assert.ok(restore.includes('AND is_deleted=FALSE'));
});

test('proposal review clearly marks deleted Blogger articles and blocks approval in the UI', () => {
  const proposalUi = readFileSync(new URL('../public/proposals.html', import.meta.url), 'utf8');
  assert.ok(proposalUi.includes("proposal.post_deleted"));
  assert.ok(proposalUi.includes("currentProposal.post_deleted"));
  assert.ok(proposalUi.includes("$('approve').classList.toggle('hidden', Boolean(currentProposal.post_deleted))"));
  assert.ok(proposalUi.includes('Este artigo foi removido do Blogger'));
  assert.ok(proposalUi.includes("$('reject').classList.remove('hidden')"));
});

test('Blogger sync and proposal mutations share a per-blog advisory lock', () => {
  const syncStart = routes.indexOf("'/blogs/:blogId/sync'");
  const syncEnd = routes.indexOf("'/blogs/:blogId/analyze'", syncStart);
  const sync = routes.slice(syncStart, syncEnd);
  const approveStart = routes.indexOf("'/proposals/:id/approve'");
  const restoreStart = routes.indexOf("'/proposals/:id/restore'");
  const approve = routes.slice(approveStart, restoreStart);
  const restore = routes.slice(restoreStart);

  const lockSql = 'pg_advisory_lock(hashtextextended($1, 0))';
  const unlockSql = 'pg_advisory_unlock(hashtextextended($1, 0))';

  for (const route of [sync, approve, restore]) {
    assert.ok(route.includes(lockSql), 'each mutation must acquire the blog lock');
    assert.ok(route.includes(unlockSql), 'each mutation must release the blog lock');
    assert.ok(route.includes('blogger-blog:'), 'lock keys must be scoped to user and blog');
  }

  assert.ok(sync.indexOf(lockSql) < sync.indexOf('listPosts('),
    'sync must lock before fetching the remote snapshot');
  assert.ok(approve.indexOf(lockSql) < approve.indexOf("'BEGIN'"),
    'approval must lock before reading and claiming a proposal');
  assert.ok(restore.indexOf(lockSql) < restore.indexOf("'BEGIN'"),
    'restore must lock before reading and claiming a backup');
});

test('backup restoration claims status under a real transaction and row lock', () => {
  const restoreStart = routes.indexOf("'/proposals/:id/restore'");
  const restore = routes.slice(restoreStart);
  assert.ok(restore.includes("await client.query('BEGIN')"));
  assert.ok(restore.includes('FOR UPDATE'));
  assert.ok(restore.includes("SET status='restoring'"));
  assert.ok(restore.includes("await client.query('COMMIT')"));
  assert.ok(restore.includes('transactionOpen = false'));
});

test('full scan reports actual imported post and page totals from the sync API response', () => {
  assert.match(ui, /var syncResultsByBlog=\{\}/);
  assert.match(ui, /syncResultsByBlog\[id\]=await api\('\/blogs\/'\+encodeURIComponent\(id\)\+'\/sync'/);
  assert.match(ui, /total\.posts\+=Number\(result\.posts\|\|result\.synced\|\|0\)/);
  assert.match(ui, /total\.pages\+=Number\(result\.pages\|\|0\)/);
  assert.match(ui, /postagens e '\+syncTotals\.pages\+' páginas importadas/);
});
