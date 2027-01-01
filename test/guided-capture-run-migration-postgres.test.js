import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const databaseUrl = process.env.LEGACY_RESTORE_TEST_DATABASE_URL;
const migration = await readFile(new URL('../db/migrations/041_guided_layout_capture_runs.sql', import.meta.url), 'utf8');
const uncappedMigration = await readFile(new URL('../db/migrations/042_remove_per_mission_capture_ceiling.sql', import.meta.url), 'utf8');
const companionTokenMigration = await readFile(new URL('../db/migrations/043_layout_camera_companion_upload_tokens.sql', import.meta.url), 'utf8');
const uncappedMissionMigration = await readFile(new URL('../db/migrations/044_remove_layout_mission_count_ceiling.sql', import.meta.url), 'utf8');
const visionValidationMigration = await readFile(new URL('../db/migrations/045_layout_camera_vision_validations.sql', import.meta.url), 'utf8');
const companionControlMigration = await readFile(new URL('../db/migrations/046_layout_camera_companion_controls.sql', import.meta.url), 'utf8');
const companionObservationMigration = await readFile(new URL('../db/migrations/050_layout_companion_observations.sql', import.meta.url), 'utf8');

test('migrations 041-046 isolate capture runs, remove ceilings, create scoped grants, store validation and remote controls', {
  skip: !databaseUrl && 'LEGACY_RESTORE_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Pool } = pg;
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const schema = 'layout_run_' + randomUUID().replaceAll('-', '');
  const client = await pool.connect();
  const runA = randomUUID();
  const runB = randomUUID();
  const otherRun = randomUUID();
  const sourceRunA = randomUUID();
  const sourceRunB = randomUUID();
  const fingerprintA = 'a'.repeat(64);
  const fingerprintB = 'b'.repeat(64);
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query('CREATE TABLE app_users (id BIGINT PRIMARY KEY)');
    await client.query('CREATE TABLE blogs (id BIGINT NOT NULL, user_id BIGINT NOT NULL, UNIQUE(id,user_id))');
    await client.query(`
      CREATE TABLE guided_layout_captures (
        id UUID PRIMARY KEY, user_id BIGINT NOT NULL, blog_id BIGINT NOT NULL,
        mission_id TEXT NOT NULL, capture_order INTEGER NOT NULL, sha256 CHAR(64) NOT NULL,
        architecture_fingerprint CHAR(64) NOT NULL, status TEXT NOT NULL DEFAULT 'ready',
        CONSTRAINT guided_layout_captures_no_duplicate_hash UNIQUE(user_id,blog_id,sha256),
        CONSTRAINT guided_layout_captures_mission_order_unique UNIQUE(user_id,blog_id,mission_id,capture_order)
      )
    `);
    await client.query(`
      CREATE TABLE guided_layout_capture_reservations (
        upload_id UUID PRIMARY KEY, user_id BIGINT NOT NULL, blog_id BIGINT NOT NULL,
        mission_id TEXT NOT NULL, capture_order INTEGER NOT NULL, sha256 CHAR(64) NOT NULL,
        architecture_fingerprint CHAR(64) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT guided_layout_capture_reservations_no_duplicate_hash UNIQUE(user_id,blog_id,sha256),
        CONSTRAINT guided_layout_capture_reservations_mission_order_unique UNIQUE(user_id,blog_id,mission_id,capture_order)
      )
    `);
    await client.query('INSERT INTO app_users(id) VALUES (7),(8)');
    await client.query('INSERT INTO blogs(id,user_id) VALUES (12,7),(22,8)');
    await client.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint)
       VALUES ($1,7,12,'header',1,$2,$3)`,
      [randomUUID(), '1'.repeat(64), fingerprintA]
    );

    await client.query(migration);
    await client.query(uncappedMigration);
    await client.query(companionTokenMigration);
    await client.query(uncappedMissionMigration);
    await client.query(visionValidationMigration);
    await client.query(companionControlMigration);
    await client.query(companionObservationMigration);

    const legacy = await client.query('SELECT count(*)::int AS n FROM guided_layout_captures WHERE capture_run_id IS NULL');
    assert.equal(legacy.rows[0].n, 1);
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint)
         VALUES ($1,7,12,'footer',1,$2,$3)`,
        [randomUUID(), '2'.repeat(64), fingerprintA]
      ),
      error => error.code === '23514' && error.constraint === 'guided_layout_capture_run_required'
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_reservations
         (upload_id,user_id,blog_id,mission_id,capture_order,sha256)
         VALUES ($1,7,12,'header',2,$2)`,
        [randomUUID(), '3'.repeat(64)]
      ),
      error => error.code === '23514' && error.constraint === 'guided_layout_capture_run_required'
    );

    await client.query(
      `INSERT INTO guided_layout_capture_runs(id,user_id,blog_id,architecture_fingerprint,source_capture_run_id)
       VALUES ($1,7,12,$2,$3),($4,7,12,$5,$6),($7,8,22,$2,$8)`,
      [runA, fingerprintA, sourceRunA, runB, fingerprintB, sourceRunB, otherRun, randomUUID()]
    );
    await client.query(
      `INSERT INTO guided_layout_capture_observations
       (user_id,blog_id,capture_run_id,architecture_fingerprint,observation)
       VALUES (7,12,$1,$2,$3::jsonb)`,
      [runA, fingerprintA, JSON.stringify({ format: 'blogger-layout-dom-observation', version: 1, nodes: [] })]
    );
    const storedObservation = await client.query(
      'SELECT user_id,blog_id,capture_run_id,observation FROM guided_layout_capture_observations WHERE capture_run_id=$1',
      [runA]
    );
    assert.equal(storedObservation.rowCount, 1);
    assert.equal(Number(storedObservation.rows[0].user_id), 7);
    assert.equal(Number(storedObservation.rows[0].blog_id), 12);
    assert.deepEqual(storedObservation.rows[0].observation, { format: 'blogger-layout-dom-observation', version: 1, nodes: [] });
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_observations
         (user_id,blog_id,capture_run_id,architecture_fingerprint,observation)
         VALUES (8,22,$1,$2,$3::jsonb)`,
        [runA, fingerprintA, JSON.stringify({ format: 'blogger-layout-dom-observation', version: 1, nodes: [] })]
      ),
      error => error.code === '23503'
    );

    const seventhCapture = await client.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
       VALUES ($1,7,12,'header',7,$2,$3,$4) RETURNING capture_order`,
      [randomUUID(), '9'.repeat(64), fingerprintA, runA]
    );
    assert.equal(seventhCapture.rows[0].capture_order, 7);
    const handoffCodeHash = 'd'.repeat(64);
    const tokenHash = 'c'.repeat(64);
    const missionPayload = [{ id: 'header', title: 'Cabeçalho', instruction: 'Capture toda a área do cabeçalho.' }];
    await client.query(
      `INSERT INTO guided_layout_capture_companion_tokens
       (handoff_code_hash,token_hash,user_id,blog_id,capture_run_id,architecture_fingerprint,mission_payload,handoff_expires_at,expires_at,exchanged_at)
       VALUES ($1,$2,7,12,$3,$4,$5::jsonb,now()+interval '2 minutes',now()+interval '15 minutes',now())`,
      [handoffCodeHash, tokenHash, runA, fingerprintA, JSON.stringify(missionPayload)]
    );
    const tokenRow = await client.query(
      'SELECT token_hash,blog_id,capture_run_id,mission_payload FROM guided_layout_capture_companion_tokens WHERE token_hash=$1',
      [tokenHash]
    );
    assert.equal(tokenRow.rowCount, 1);
    assert.equal(String(tokenRow.rows[0].blog_id), '12');
    assert.equal(tokenRow.rows[0].capture_run_id, runA);
    assert.deepEqual(tokenRow.rows[0].mission_payload, missionPayload);
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_companion_tokens
         (handoff_code_hash,token_hash,user_id,blog_id,capture_run_id,architecture_fingerprint,handoff_expires_at,expires_at)
         VALUES ($1,$2,7,12,$3,$4,now()+interval '20 minutes',now()+interval '15 minutes')`,
        ['e'.repeat(64), 'f'.repeat(64), runA, fingerprintA]
      ),
      error => error.code === '23514' &&
        ['guided_layout_capture_companion_tokens_expiry_order_check', 'guided_layout_capture_companion_tokens_exchange_pair_check'].includes(error.constraint)
    );
    const validationResult = {
      passed: true,
      coverageComplete: true,
      readable: true,
      summary: 'Cobertura completa.',
      missingAreas: [],
      captureAssessment: []
    };
    await client.query(
      `INSERT INTO guided_layout_capture_mission_validations
       (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint,status,result,provider,model)
       VALUES (7,12,$1,'header',$2,'approved',$3::jsonb,'openai','test-vision-model')`,
      [runA, fingerprintA, JSON.stringify(validationResult)]
    );
    const storedValidation = await client.query(
      `SELECT status,result,provider,model FROM guided_layout_capture_mission_validations
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1 AND mission_id='header'`,
      [runA]
    );
    assert.equal(storedValidation.rows[0].status, 'approved');
    assert.deepEqual(storedValidation.rows[0].result, validationResult);
    assert.equal(storedValidation.rows[0].provider, 'openai');
    await client.query(
      `INSERT INTO guided_layout_capture_run_progress
       (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint,next_index)
       VALUES (7,12,$1,'mission-after-thirty',$2,31)`,
      [runA, fingerprintA]
    );
    await client.query(
      `INSERT INTO guided_layout_capture_companion_controls
       (user_id,blog_id,capture_run_id,state)
       VALUES (7,12,$1,'running')`,
      [runA]
    );
    await client.query(
      `UPDATE guided_layout_capture_companion_controls
       SET state='paused',revision=revision+1,updated_at=now()
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1`,
      [runA]
    );
    const pausedControl = await client.query(
      `SELECT state,revision FROM guided_layout_capture_companion_controls
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1`,
      [runA]
    );
    assert.equal(pausedControl.rows[0].state, 'paused');
    assert.equal(Number(pausedControl.rows[0].revision), 2);
    await client.query(
      `UPDATE guided_layout_capture_companion_controls
       SET state='stopped',revision=revision+1,updated_at=now()
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1`,
      [runA]
    );
    const stoppedControl = await client.query(
      `SELECT state,revision FROM guided_layout_capture_companion_controls
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1`,
      [runA]
    );
    assert.equal(stoppedControl.rows[0].state, 'stopped');
    assert.equal(Number(stoppedControl.rows[0].revision), 3);
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_companion_controls
         (user_id,blog_id,capture_run_id,state) VALUES (8,12,$1,'running')`,
        [runA]
      ),
      error => error.code === '23503'
    );
    const highMissionProgress = await client.query(
      `SELECT next_index FROM guided_layout_capture_run_progress
       WHERE user_id=7 AND blog_id=12 AND capture_run_id=$1 AND mission_id='mission-after-thirty'`,
      [runA]
    );
    assert.equal(highMissionProgress.rows[0].next_index, 31);

    await client.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
       VALUES ($1,7,12,'header',1,$2,$3,$4)`,
      [randomUUID(), '4'.repeat(64), fingerprintA, runA]
    );

    // Exercise the same source-bound predicates used by the resume and active-run API paths.
    const resumeMatch = await client.query(
      `SELECT id FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND architecture_fingerprint=$4
         AND source_capture_run_id=$5`,
      [runA, 7, 12, fingerprintA, sourceRunA]
    );
    assert.equal(resumeMatch.rowCount, 1);
    const resumeMismatch = await client.query(
      `SELECT id FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND architecture_fingerprint=$4
         AND source_capture_run_id=$5`,
      [runA, 7, 12, fingerprintA, sourceRunB]
    );
    assert.equal(resumeMismatch.rowCount, 0);
    const activeMatch = await client.query(
      `SELECT id FROM guided_layout_capture_runs
       WHERE user_id=$1 AND blog_id=$2 AND architecture_fingerprint=$3
         AND source_capture_run_id=$4 AND status='active'`,
      [7, 12, fingerprintA, sourceRunA]
    );
    assert.equal(activeMatch.rowCount, 1);
    const activeMismatch = await client.query(
      `SELECT id FROM guided_layout_capture_runs
       WHERE user_id=$1 AND blog_id=$2 AND architecture_fingerprint=$3
         AND source_capture_run_id=$4 AND status='active'`,
      [7, 12, fingerprintA, sourceRunB]
    );
    assert.equal(activeMismatch.rowCount, 0);
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_runs(id,user_id,blog_id,architecture_fingerprint,source_capture_run_id)
         VALUES ($1,7,12,$2,$3)`,
        [randomUUID(), fingerprintA, randomUUID()]
      ),
      error => error.code === '23505'
    );
    await client.query(
      `UPDATE guided_layout_capture_runs SET status='completed',completed_at=now() WHERE id=$1`,
      [runA]
    );
    await client.query(
      `INSERT INTO guided_layout_capture_runs(id,user_id,blog_id,architecture_fingerprint,source_capture_run_id)
       VALUES ($1,7,12,$2,$3)`,
      [randomUUID(), fingerprintA, randomUUID()]
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,7,12,'header',2,$2,$3,$4)`,
        [randomUUID(), '4'.repeat(64), fingerprintA, runA]
      ),
      error => error.code === '23505'
    );
    await client.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
       VALUES ($1,7,12,'header',1,$2,$3,$4)`,
      [randomUUID(), '4'.repeat(64), fingerprintB, runB]
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,7,12,'footer',1,$2,$3,$4)`,
        [randomUUID(), '6'.repeat(64), fingerprintB, runA]
      ),
      error => error.code === '23514' && error.constraint === 'guided_layout_capture_run_fingerprint_mismatch'
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,7,12,'footer',1,$2,$3,$4)`,
        [randomUUID(), '5'.repeat(64), fingerprintA, otherRun]
      ),
      error => error.code === '23503'
    );
    await client.query(
      `INSERT INTO guided_layout_capture_reservations
       (upload_id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
       VALUES ($1,7,12,'footer',1,$2,$3,$4)`,
      [randomUUID(), '7'.repeat(64), fingerprintA, runA]
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_reservations
         (upload_id,user_id,blog_id,mission_id,capture_order,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,7,12,'footer',2,$2,$3,$4)`,
        [randomUUID(), '8'.repeat(64), fingerprintB, runA]
      ),
      error => error.code === '23514' && error.constraint === 'guided_layout_capture_run_fingerprint_mismatch'
    );
    await client.query(
      `INSERT INTO guided_layout_capture_run_progress
       (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint)
       VALUES (7,12,$1,'header',$2)`,
      [runA, fingerprintA]
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_run_progress
         (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint)
         VALUES (7,12,$1,'footer',$2)`,
        [otherRun, fingerprintA]
      ),
      error => error.code === '23503'
    );
    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_run_progress
         (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint)
         VALUES (7,12,$1,'sidebar',$2)`,
        [runA, fingerprintB]
      ),
      error => error.code === '23514' && error.constraint === 'guided_layout_capture_run_fingerprint_mismatch'
    );
  } finally {
    try { await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); } catch {}
    client.release();
    await pool.end();
  }
});
