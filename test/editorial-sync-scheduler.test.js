import test from 'node:test';
import assert from 'node:assert/strict';
import { runEditorialSyncBatch } from '../src/editorial-sync-scheduler.js';

test('scheduled sync processes only each tenant's selected active Blogger in a bounded batch', async () => {
  let captured;
  const refreshed = [];
  const result = await runEditorialSyncBatch({
    batchSize: 2,
    query: async (sql, params) => {
      captured = { sql, params };
      return { rows: [{ user_id: '17', blog_id: '101' }, { user_id: '28', blog_id: '202' }] };
    },
    refresh: async (userId, blogId) => {
      refreshed.push([userId, blogId]);
      if (userId === 28) throw new Error('private provider detail');
      return { total_blogs: 1, successful_blogs: 1, failed_blogs: 0, skipped_blogs: 0 };
    }
  });
  assert.deepEqual(captured.params, [2]);
  assert.match(captured.sql, /JOIN user_subscriptions/);
  assert.match(captured.sql, /JOIN plans/);
  assert.match(captured.sql, /s\.user_id=b\.user_id/);
  assert.doesNotMatch(captured.sql, /b\.is_active=TRUE/);
  assert.match(captured.sql, /WHERE \(\s*s\.status/);
  assert.deepEqual(refreshed, [[17, '101'], [28, '202']]);
  assert.equal(result.processed_users, 2);
  assert.equal(result.successful_users, 1);
  assert.equal(result.failed_users, 1);
  assert.equal(result.results[1].error, 'sync_failed');
});

test('scheduled sync clamps batch size to ten and handles no eligible selected active blogs', async () => {
  let params;
  const result = await runEditorialSyncBatch({
    batchSize: 1000,
    query: async (_sql, values) => { params = values; return { rows: [] }; },
    refresh: async () => ({})
  });
  assert.deepEqual(params, [10]);
  assert.equal(result.processed_users, 0);
  assert.equal(result.ok, true);
});

test('scheduled sync rejects missing dependencies', async () => {
  await assert.rejects(
    runEditorialSyncBatch({ query: null, refresh: async () => ({}) }),
    /editorial_sync_scheduler_dependencies_required/
  );
});

test('scheduled sync marks partial catalog results as incomplete', async () => {
  const result = await runEditorialSyncBatch({
    query: async () => ({ rows: [{ user_id: 39, blog_id: '303' }] }),
    refresh: async (_userId, blogId) => { assert.equal(blogId, '303'); return { total_blogs: 1, successful_blogs: 0, failed_blogs: 1 }; }
  });
  assert.equal(result.successful_users, 0);
  assert.equal(result.failed_users, 1);
  assert.equal(result.partial_users, 1);
  assert.equal(result.ok, false);
  assert.equal(result.results[0].status, 'partial');
});

test('scheduled sync does not refresh inactive connected blogs', async () => {
  let capturedSql = '';
  let refreshCalls = 0;
  await runEditorialSyncBatch({
    query: async sql => { capturedSql = sql; return { rows: [] }; },
    refresh: async () => { refreshCalls++; return {}; }
  });
  assert.match(capturedSql, /b\\.is_active=TRUE/);
  assert.equal(refreshCalls, 0);
});
