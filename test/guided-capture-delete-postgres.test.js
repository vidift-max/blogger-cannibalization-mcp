import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { deleteGuidedCaptureEvidence } from '../src/guided-capture-delete.js';

const connectionString = process.env.GUIDED_CAPTURE_DELETE_TEST_DATABASE_URL;
const enabled = Boolean(connectionString);
const schema = 'capture_delete_' + randomUUID().replaceAll('-', '');
let admin;
let pool;
const ownerId = '101';
const blogId = '987654321';
const runId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const captureId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherRunId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const otherCaptureId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const objectKey = 'guided-captures/101/987654321/aaaaaaaa/image.webp';

test('guided capture deletion PostgreSQL recovery integration', { skip: !enabled }, async t => {
  admin = new pg.Pool({ connectionString });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
  await pool.query(`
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
  await t.test('storage failure leaves a retryable tombstone and clears only this run progress', async () => {
    await seed();
    await pool.query(
      'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6)',
      [otherCaptureId, ownerId, blogId, otherRunId, 'guided-captures/101/987654321/cccccccc/other.webp', 'ready']
    );
    await pool.query(
      'INSERT INTO guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,mission_id) VALUES ($1,$2,$3,$4)',
      [ownerId, blogId, otherRunId, 'footer']
    );
    let attempts = 0;
    await assert.rejects(deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId,
      deleteObject: async key => { attempts++; assert.equal(key, objectKey); throw new Error('temporary storage failure'); }
    }), /temporary storage failure/);
    assert.equal(attempts, 1);
    assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'deleting');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [runId])).rows[0].n, 0);
    const retry = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId,
      deleteObject: async key => { assert.equal(key, objectKey); return true; }
    });
    assert.equal(retry.status, 'deleted');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_captures WHERE id=$1 AND capture_run_id=$2', [otherCaptureId, otherRunId])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_capture_run_progress WHERE capture_run_id=$1 AND mission_id=$2', [otherRunId, 'footer'])).rows[0].n, 1);
  });

  await t.test('progress reset failure rolls back deletion intent before touching storage', async () => {
    await seed();
    await pool.query(`
      CREATE FUNCTION reject_progress_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected progress failure'; END; $$;
      CREATE TRIGGER reject_progress_delete BEFORE DELETE ON guided_layout_capture_run_progress
      FOR EACH ROW EXECUTE FUNCTION reject_progress_delete();
    `);
    let storageCalls = 0;
    await assert.rejects(deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId,
      deleteObject: async () => { storageCalls++; }
    }), /injected progress failure/);
    assert.equal(storageCalls, 0);
    assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'ready');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_capture_run_progress')).rows[0].n, 1);
    await pool.query('DROP TRIGGER reject_progress_delete ON guided_layout_capture_run_progress; DROP FUNCTION reject_progress_delete()');
  });

  await t.test('database finalization failure after remote deletion is reconciled safely on retry', async () => {
    await seed();
    await pool.query(`
      CREATE FUNCTION reject_capture_delete() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected finalization failure'; END; $$;
      CREATE TRIGGER reject_capture_delete BEFORE DELETE ON guided_layout_captures
      FOR EACH ROW EXECUTE FUNCTION reject_capture_delete();
    `);
    let objectExists = true;
    const removeObject = async () => { objectExists = false; return true; };
    await assert.rejects(deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId, deleteObject: removeObject
    }), /injected finalization failure/);
    assert.equal(objectExists, false);
    assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].status, 'deleting');
    await pool.query('DROP TRIGGER reject_capture_delete ON guided_layout_captures; DROP FUNCTION reject_capture_delete()');
    const retry = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId,
      deleteObject: async () => { assert.equal(objectExists, false); return true; }
    });
    assert.equal(retry.status, 'deleted');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_captures')).rows[0].n, 0);
  });

  await t.test('concurrent DELETE retries remain idempotent while storage removal is in flight', async () => {
    await seed();
    let releaseStorage;
    let bothStorageCallsStarted;
    const started = new Promise(resolve => { bothStorageCallsStarted = resolve; });
    const gate = new Promise(resolve => { releaseStorage = resolve; });
    let storageCalls = 0;
    const deleteObject = async key => {
      assert.equal(key, objectKey);
      storageCalls++;
      if (storageCalls === 2) bothStorageCallsStarted();
      await gate;
      return true;
    };
    const first = deleteGuidedCaptureEvidence({ pool, userId: ownerId, captureId, runId, deleteObject });
    const second = deleteGuidedCaptureEvidence({ pool, userId: ownerId, captureId, runId, deleteObject });
    await started;
    releaseStorage();
    const results = await Promise.all([first, second]);
    assert.equal(results.every(result => result.status === 'deleted'), true);
    assert.equal(storageCalls, 2);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_captures WHERE id=$1', [captureId])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM guided_layout_capture_run_progress WHERE capture_run_id=$1', [runId])).rows[0].n, 0);
  });

  await t.test('active inspection evidence cannot be deleted', async () => {
    await seed();
    await pool.query(
      'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6)',
      [otherCaptureId, ownerId, blogId, otherRunId, 'guided-captures/101/987654321/cccccccc/active.webp', 'ready']
    );
    let storageCalls = 0;
    const result = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId: otherCaptureId, runId: otherRunId,
      deleteObject: async () => { storageCalls++; }
    });
    assert.equal(result.status, 'active_run');
    assert.equal(storageCalls, 0);
    assert.equal((await pool.query('SELECT status FROM guided_layout_captures WHERE id=$1', [otherCaptureId])).rows[0].status, 'ready');
  });

  await t.test('another owner or run cannot delete the capture and repeated deletion is harmless', async () => {
    await seed();
    const denied = await deleteGuidedCaptureEvidence({
      pool, userId: '202', captureId, runId,
      deleteObject: async () => assert.fail('must not touch object')
    });
    assert.equal(denied.status, 'not_found');
    const wrongRun = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      deleteObject: async () => assert.fail('must not touch object')
    });
    assert.equal(wrongRun.status, 'not_found');
    const done = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId, deleteObject: async () => true
    });
    assert.equal(done.status, 'deleted');
    const repeated = await deleteGuidedCaptureEvidence({
      pool, userId: ownerId, captureId, runId,
      deleteObject: async () => assert.fail('already deleted')
    });
    assert.equal(repeated.status, 'not_found');
  });

  await t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  });
});

async function seed() {
  await pool.query('TRUNCATE guided_layout_capture_run_progress, guided_layout_captures, guided_layout_capture_runs, editorial_selected_blogs');
  await pool.query('INSERT INTO editorial_selected_blogs(user_id,blog_id) VALUES ($1,$2)', [ownerId, blogId]);
  await pool.query(
    'INSERT INTO guided_layout_capture_runs(id,user_id,blog_id,status) VALUES ($1,$2,$3,$4),($5,$2,$3,$6)',
    [runId, ownerId, blogId, 'completed', otherRunId, 'active']
  );
  await pool.query(
    'INSERT INTO guided_layout_captures(id,user_id,blog_id,capture_run_id,object_key,status) VALUES ($1,$2,$3,$4,$5,$6)',
    [captureId, ownerId, blogId, runId, objectKey, 'ready']
  );
  await pool.query(
    'INSERT INTO guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,mission_id) VALUES ($1,$2,$3,$4)',
    [ownerId, blogId, runId, 'header']
  );
}
