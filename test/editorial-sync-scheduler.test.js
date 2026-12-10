import test from 'node:test';
import assert from 'node:assert/strict';
import { runEditorialSyncBatch } from '../src/editorial-sync-scheduler.js';

test('scheduled sync processes only active tenant accounts in a bounded batch', async () => {
  let captured;
  const refreshed = [];
  const result = await runEditorialSyncBatch({
    batchSize: 2,
    query: async (sql, params) => {
      captured = { sql, params };
      return { rows: [{ user_id: '17' }, { user_id: '28' }] };
    },
    refresh: async userId => {
      refreshed.push(userId);
      if (userId === 28) throw new Error('private provider detail');
      return { total_blogs: 3, successful_blogs: 3, failed_blogs: 0, skipped_blogs: 0 };
    }
  });
  assert.deepEqual(captured.params, [2]);
  assert.match(captured.sql, /JOIN user_subscriptions/);
  assert.match(captured.sql, /JOIN plans/);
  assert.match(captured.sql, /s\.user_id=b\.user_id/);
  assert.deepEqual(refreshed, [17, 28]);
  assert.equal(result.processed_users, 2);
  assert.equal(result.successful_users, 1);
  assert.equal(result.failed_users, 1);
  assert.equal(result.results[1].error, 'sync_failed');
});

test('scheduled sync clamps batch size to ten and handles no active customers', async () => {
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
    query: async () => ({ rows: [{ user_id: 39 }] }),
    refresh: async () => ({ total_blogs: 3, successful_blogs: 2, failed_blogs: 1 })
  });
  assert.equal(result.successful_users, 0);
  assert.equal(result.failed_users, 1);
  assert.equal(result.partial_users, 1);
  assert.equal(result.ok, false);
  assert.equal(result.results[0].status, 'partial');
});
