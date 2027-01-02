import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const databaseUrl = process.env.LEGACY_RESTORE_TEST_DATABASE_URL;

test('migrations 038-039 create tenant-scoped Layout capture vault and atomic upload reservations', {
  skip: !databaseUrl && 'LEGACY_RESTORE_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Pool } = pg;
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const schema = 'layout_vault_' + randomUUID().replaceAll('-', '');
  const client = await pool.connect();
  const fingerprint = 'a'.repeat(64);
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE app_users (id BIGINT PRIMARY KEY);
      CREATE TABLE blogs (
        id BIGINT NOT NULL,
        user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
        PRIMARY KEY(id,user_id)
      );
      INSERT INTO app_users(id) VALUES (7),(8);
      INSERT INTO blogs(id,user_id) VALUES (12,7),(22,8);
    `);

    for (const file of [
      '038_guided_layout_capture_vault.sql',
      '039_guided_layout_capture_reservations.sql'
    ]) {
      const sql = await readFile(new URL('../db/migrations/' + file, import.meta.url), 'utf8');
      await client.query(sql);
    }

    const captureId = randomUUID();
    const objectKey = `users/7/blogs/12/layout-captures/${captureId}.webp`;
    await client.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,mime_type,
        byte_size,width,height,sha256,architecture_fingerprint)
       VALUES ($1,7,12,'header','Cabeçalho',1,$2,'image/webp',1024,1200,800,$3,$4)`,
      [captureId,objectKey,'b'.repeat(64),fingerprint]
    );
    const progress = await client.query(
      `INSERT INTO guided_layout_mission_progress
       (user_id,blog_id,mission_id,architecture_fingerprint,evidence,next_index)
       VALUES (7,12,'header',$1,'{"captured":true}'::jsonb,1)
       RETURNING evidence,next_index`,
      [fingerprint]
    );
    assert.deepEqual(progress.rows[0].evidence,{captured:true});
    assert.equal(progress.rows[0].next_index,1);

    const uploadId = randomUUID();
    await client.query(
      `INSERT INTO guided_layout_capture_reservations
       (upload_id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,
        byte_size,sha256,architecture_fingerprint)
       VALUES ($1::uuid,7,12,'footer','Rodapé',1,
        'users/7/blogs/12/layout-captures/' || $1::uuid::text || '.webp',
        2048,$2,$3)`,
      [uploadId,'c'.repeat(64),fingerprint]
    );

    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,mime_type,
          byte_size,width,height,sha256,architecture_fingerprint)
         VALUES ($1,7,22,'header','Cabeçalho',2,'users/7/blogs/22/layout-captures/x.webp',
          'image/webp',1024,1200,800,$2,$3)`,
        [randomUUID(),'d'.repeat(64),fingerprint]
      ),
      error => error.code === '23503'
    );

    await assert.rejects(
      client.query(
        `INSERT INTO guided_layout_capture_reservations
         (upload_id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,
          byte_size,sha256,architecture_fingerprint)
         VALUES ($1,7,12,'footer','Rodapé',2,'users/8/blogs/12/layout-captures/invalid.webp',
          2048,$2,$3)`,
        [randomUUID(),'e'.repeat(64),fingerprint]
      ),
      error => error.code === '23514'
    );

    const counts = await client.query(`
      SELECT
        (SELECT count(*)::int FROM guided_layout_captures) AS captures,
        (SELECT count(*)::int FROM guided_layout_capture_reservations) AS reservations,
        (SELECT count(*)::int FROM guided_layout_mission_progress) AS progress
    `);
    assert.deepEqual(counts.rows[0],{captures:1,reservations:1,progress:1});
  } finally {
    try { await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { client.release(); await pool.end(); }
  }
});
