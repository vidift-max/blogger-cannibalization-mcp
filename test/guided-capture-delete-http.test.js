import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import { randomUUID, createHash } from 'node:crypto';
import { createCurrentUserMiddleware, createRequireCsrf } from '../src/session-auth.js';
import { registerGuidedCaptureDeleteRoute } from '../src/guided-capture-delete-route.js';

const connectionString = process.env.GUIDED_CAPTURE_DELETE_HTTP_TEST_DATABASE_URL;
const enabled = Boolean(connectionString);
const schema = 'capture_delete_http_' + randomUUID().replaceAll('-', '');
const hash = value => createHash('sha256').update(String(value)).digest('hex');
const ownerId = '101';
const otherUserId = '202';
const blogId = '987654321';
const runId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherRunId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const captureId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherCaptureId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const unselectedBlogCaptureId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const cleanupCaptureId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const cleanupRunId = '99999999-9999-4999-8999-999999999999';
const objectKey = 'users/101/blogs/987654321/layout-captures/capture.webp';

test('guided capture delete HTTP integration: session, CSRF, ownership, run isolation and recovery', { skip: !enabled }, async t => {
  const admin = new pg.Pool({ connectionString });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
  let storageConfig = { testOnly: true };
  const storageCalls = [];
  let failNextStorageDelete = false;
  const query = (sql, params = []) => pool.query(sql, params);
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  const router = express.Router();
  registerGuidedCaptureDeleteRoute(router, {
    pool,
    currentUser: createCurrentUserMiddleware({ query }),
    requireCsrf: createRequireCsrf(),
    getStorageConfig: () => storageConfig,
    deleteObject: async ({ config, objectKey: key }) => {
      assert.equal(config, storageConfig);
      storageCalls.push(key);
      if (failNextStorageDelete) {
        failNextStorageDelete = false;
        throw Object.assign(new Error('temporary storage timeout'), { code: 'ETIMEDOUT' });
      }
      return true;
    }
  });
  app.use('/api/editorial/media', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/editorial/media/guided-captures/${captureId}?captureRunId=${runId}`;

  async function request({ sid, csrf, url = base } = {}) {
    const headers = {};
    if (sid) headers.cookie = `sid=${sid}`;
    if (csrf) headers['x-csrf-token'] = csrf;
    return fetch(url, { method: 'DELETE', headers });
  }

  try {
    await pool.query(`
      CREATE TABLE app_users (id text PRIMARY KEY, email text, display_name text);
      CREATE TABLE user_sessions (id_hash text PRIMARY KEY, user_id text NOT NULL, csrf_hash text NOT NULL, expires_at timestamptz NOT NULL);
      CREATE TABLE editorial_selected_blogs (user_id text NOT NULL, blog_id text NOT NULL);
      CREATE TABLE guided_layout_capture_runs (
        id uuid PRIMARY KEY, user_id text NOT NULL, blog_id text NOT NULL, status text NOT NULL
      );
      CREATE TABLE guided_layout_captures (
        id uuid PRIMARY KEY, user_id text NOT NULL, blog_id text NOT NULL,
        capture_run_id uuid NOT NULL, object_key text NOT NULL, status text NOT NULL
      );
      CREATE TABLE guided_layout_capture_run_progress (
        user_id text NOT NULL, blog_id text NOT NULL, capture_run_id uuid NOT NULL,
        mission_id text NOT NULL
      );
    `);
    const ownerSid = 'owner-session-secret';
    const ownerCsrf = 'owner-csrf-secret';
    const otherSid = 'other-session-secret';
    const otherCsrf = 'other-csrf-secret';
    await pool.query('INSERT INTO app_users(id,email,display_name) VALUES ($1,$2,$3),($4,$5,$6)', [
      ownerId, 'owner@example.test', 'Owner', otherUserId, 'other@example.test', 'Other'
    ]);
    await pool.query(
      'INSERT INTO user_sessions(id_hash,user_id,csrf_hash,expires_at) VALUES ($1,$2,$3,now()+interval \'1 hour\'),($4,$5,$6,now()+interval \'1 hour\'),($7,$8,$9,now()-interval \'1 minute\')',
      [hash(ownerSid), ownerId, hash(ownerCsrf), hash(otherSid), otherUserId, hash(otherCsrf), hash('expired-session'), ownerId, hash(ownerCsrf)]
    );
    await pool.query('INSERT INTO editorial_selected_blogs(user_id,blog_id) VALUES ($1,$2)', [ownerId, blogId]);
    await pool.query(
      'INSERT INTO guided_layout_capture_runs(id,user_id,blog_id,status) VALUES ($1,$2,$3,$4),($5,$2,$3,$6),($7,$2,$3,$4)',
      [runId, ownerId, blogId, 'completed', otherRunId, 'active', cleanupRunId]
    );
    await pool.query(
      'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6),($7,$2,$3,$8,$9,$6)',
      [captureId, ownerId, blogId, runId, objectKey, 'ready', otherCaptureId, otherRunId, 'users/101/blogs/987654321/layout-captures/other.webp']
    );
    await pool.query(
      'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6)',
      [unselectedBlogCaptureId, ownerId, '999999999', runId, 'users/101/blogs/999999999/layout-captures/unselected.webp', 'ready']
    );
    await pool.query(
      'INSERT INTO guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,mission_id) VALUES ($1,$2,$3,$4),($1,$2,$5,$6)',
      [ownerId, blogId, runId, 'header', otherRunId, 'footer']
    );
    await pool.query(
      'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6)',
      [cleanupCaptureId, ownerId, blogId, cleanupRunId, 'users/101/blogs/987654321/layout-captures/cleanup.webp', 'ready']
    );
    await pool.query(
      'INSERT INTO guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,mission_id) VALUES ($1,$2,$3,$4)',
      [ownerId, blogId, cleanupRunId, 'sidebar']
    );

    await t.test('rejects missing and expired sessions', async () => {
      assert.equal((await request()).status, 401);
      assert.equal((await request({ sid: 'expired-session', csrf: ownerCsrf })).status, 401);
      assert.equal((await request({ sid: 'unknown-session', csrf: ownerCsrf })).status, 401);
      assert.equal(storageCalls.length, 0);
    });

    await t.test('rejects invalid CSRF before touching storage or data', async () => {
      assert.equal((await request({ sid: ownerSid })).status, 403);
      const response = await request({ sid: ownerSid, csrf: 'wrong-token' });
      assert.equal(response.status, 403);
      assert.equal(storageCalls.length, 0);
    });

    await t.test('fails closed when private storage is not configured', async () => {
      storageConfig = null;
      const response = await request({ sid: ownerSid, csrf: ownerCsrf });
      assert.equal(response.status, 503);
      assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'ready');
      storageConfig = { testOnly: true };
    });

    await t.test('blocks cross-user and cross-run deletes without affecting evidence', async () => {
      const otherUserResponse = await request({ sid: otherSid, csrf: otherCsrf });
      assert.equal(otherUserResponse.status, 404);
      const wrongRunUrl = base.replace(runId, otherRunId);
      const wrongRunResponse = await request({ sid: ownerSid, csrf: ownerCsrf, url: wrongRunUrl });
      assert.equal(wrongRunResponse.status, 404);
      const unselectedBlogUrl = base.replace(captureId, unselectedBlogCaptureId);
      const unselectedBlogResponse = await request({ sid: ownerSid, csrf: ownerCsrf, url: unselectedBlogUrl });
      assert.equal(unselectedBlogResponse.status, 404);
      assert.equal(storageCalls.length, 0);
      const preserved = await pool.query(
        'SELECT status FROM guided_layout_captures WHERE id=$1 AND capture_run_id=$2',
        [otherCaptureId, otherRunId]
      );
      assert.equal(preserved.rowCount, 1);
      const progress = await pool.query(
        'SELECT mission_id FROM guided_layout_capture_run_progress WHERE capture_run_id=$1',
        [otherRunId]
      );
      assert.deepEqual(progress.rows.map(row => row.mission_id), ['footer']);
    });

    await t.test('blocks deletion of evidence from an active inspection at the server boundary', async () => {
      const activeUrl = base.replace(captureId, otherCaptureId).replace(runId, otherRunId);
      const response = await request({ sid: ownerSid, csrf: ownerCsrf, url: activeUrl });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: 'guided_capture_active_run_deletion_blocked' });
      assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [otherCaptureId])).rows[0].status, 'ready');
      assert.equal((await pool.query('SELECT 1 FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [otherRunId])).rowCount, 1);
      assert.equal(storageCalls.length, 0);
    });

    await t.test('maps a progress-reset database failure to HTTP 503 without touching storage', async () => {
      await pool.query(`
        CREATE FUNCTION fail_capture_progress_reset() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.capture_run_id = '${runId}'::uuid THEN
            RAISE EXCEPTION 'injected progress reset failure';
          END IF;
          RETURN OLD;
        END;
        $$;
        CREATE TRIGGER fail_capture_progress_reset
        BEFORE DELETE ON guided_layout_capture_run_progress
        FOR EACH ROW EXECUTE FUNCTION fail_capture_progress_reset();
      `);
      try {
        const response = await request({ sid: ownerSid, csrf: ownerCsrf });
        assert.equal(response.status, 503);
        assert.deepEqual(await response.json(), { error: 'guided_capture_delete_retry_required' });
        assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'ready');
        assert.equal(storageCalls.length, 0);
      } finally {
        await pool.query('DROP TRIGGER IF EXISTS fail_capture_progress_reset ON guided_layout_capture_run_progress');
        await pool.query('DROP FUNCTION IF EXISTS fail_capture_progress_reset()');
      }
    });

    await t.test('maps final capture-row cleanup failure to HTTP 503 and retries the tombstone safely', async () => {
      const cleanupUrl = base.replace(captureId, cleanupCaptureId).replace(runId, cleanupRunId);
      await pool.query(`
        CREATE FUNCTION fail_capture_final_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.id = '${cleanupCaptureId}'::uuid THEN
            RAISE EXCEPTION 'injected final capture cleanup failure';
          END IF;
          RETURN OLD;
        END;
        $$;
        CREATE TRIGGER fail_capture_final_cleanup
        BEFORE DELETE ON guided_layout_captures
        FOR EACH ROW EXECUTE FUNCTION fail_capture_final_cleanup();
      `);
      try {
        const first = await request({ sid: ownerSid, csrf: ownerCsrf, url: cleanupUrl });
        assert.equal(first.status, 503);
        assert.deepEqual(await first.json(), { error: 'guided_capture_delete_retry_required' });
        assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [cleanupCaptureId])).rows[0].status, 'deleting');
        assert.equal((await pool.query('SELECT 1 FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [cleanupRunId])).rowCount, 0);
      } finally {
        await pool.query('DROP TRIGGER IF EXISTS fail_capture_final_cleanup ON guided_layout_captures');
        await pool.query('DROP FUNCTION IF EXISTS fail_capture_final_cleanup()');
      }
      const retry = await request({ sid: ownerSid, csrf: ownerCsrf, url: cleanupUrl });
      assert.equal(retry.status, 200);
      assert.equal((await pool.query('SELECT 1 FROM guided_layout_captures WHERE id=$1', [cleanupCaptureId])).rowCount, 0);
    });

    await t.test('keeps a retryable tombstone on storage failure, then deletes and treats repeats as not found', async () => {
      const callsBefore = storageCalls.length;
      failNextStorageDelete = true;
      const first = await request({ sid: ownerSid, csrf: ownerCsrf });
      assert.equal(first.status, 503);
      assert.deepEqual((await first.json()), { error: 'guided_capture_delete_retry_required' });
      assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'deleting');
      assert.equal((await pool.query('SELECT 1 FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [runId])).rowCount, 0);
      assert.equal((await pool.query('SELECT 1 FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [otherRunId])).rowCount, 1);

      const retry = await request({ sid: ownerSid, csrf: ownerCsrf });
      assert.equal(retry.status, 200);
      assert.deepEqual(await retry.json(), { ok: true, deletedCaptureId: captureId, missionProgressReset: true });
      assert.equal((await pool.query('SELECT 1 FROM guided_layout_captures WHERE id=$1', [captureId])).rowCount, 0);
      assert.equal(storageCalls.length, callsBefore + 2);

      const repeated = await request({ sid: ownerSid, csrf: ownerCsrf });
      assert.equal(repeated.status, 404);
      assert.equal(storageCalls.length, callsBefore + 2);
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
