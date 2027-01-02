import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const databaseUrl = process.env.LEGACY_RESTORE_TEST_DATABASE_URL;

test('migrations 047-048 enforce reviewed knowledge, private AdSense consent and five-blog aggregation floor', {
  skip: !databaseUrl && 'LEGACY_RESTORE_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Pool } = pg;
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const schema = 'editorial_knowledge_' + randomUUID().replaceAll('-', '');
  const client = await pool.connect();
  const userId = 7;
  const blogId = 12;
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
      '047_editorial_intelligence_knowledge.sql',
      '048_adsense_observatory_collective_learning.sql'
    ]) {
      const sql = await readFile(new URL('../db/migrations/' + file, import.meta.url), 'utf8');
      await client.query(sql);
    }

    const knowledge = await client.query(
      `SELECT id,status,visibility,reviewed_at
       FROM editorial_intelligence_knowledge
       WHERE id='adsense-site-readiness-unique-content'`
    );
    assert.equal(knowledge.rowCount,1);
    assert.equal(knowledge.rows[0].status,'approved');
    assert.equal(knowledge.rows[0].visibility,'shared_anonymized');
    assert.ok(knowledge.rows[0].reviewed_at);

    await assert.rejects(
      client.query(
        `INSERT INTO adsense_oauth_connections
         (user_id,consent_version,consented_at,scopes)
         VALUES (7,'v1',now(),ARRAY['https://www.googleapis.com/auth/adsense']::text[])`
      ),
      error => error.code === '23514'
    );
    await client.query(
      `INSERT INTO adsense_oauth_connections
       (user_id,consent_version,consented_at,scopes)
       VALUES (7,'v1',now(),ARRAY['https://www.googleapis.com/auth/adsense.readonly']::text[])`
    );

    const observationId = randomUUID();
    await assert.rejects(
      client.query(
        `INSERT INTO editorial_monetization_observations
         (id,user_id,blog_id,share_anonymized,status)
         VALUES ($1,7,12,true,'pending_review')`,
        [observationId]
      ),
      error => error.code === '23514'
    );
    await client.query(
      `INSERT INTO editorial_monetization_observations
       (id,user_id,blog_id,share_anonymized,consent_version,consented_at,status)
       VALUES ($1,7,12,true,'v1',now(),'pending_review')`,
      [observationId]
    );

    await assert.rejects(
      client.query(
        `INSERT INTO editorial_monetization_cohorts
         (id,niche,cohort_size,pattern_summary,status)
         VALUES ($1,'finanças',4,'Padrão observado em quatro blogs.','approved')`,
        [randomUUID()]
      ),
      error => error.code === '23514'
    );
    const cohortId = randomUUID();
    await client.query(
      `INSERT INTO editorial_monetization_cohorts
       (id,niche,cohort_size,pattern_summary,status)
       VALUES ($1,'finanças',5,'Padrão agregado sem alegação causal.','approved')`,
      [cohortId]
    );

    await assert.rejects(
      client.query(
        `INSERT INTO editorial_adsense_assistance_consents
         (user_id,blog_id,consent_version) VALUES (7,22,'v1')`
      ),
      error => error.code === '23503'
    );
    const tables = await client.query(
      `SELECT count(*)::int AS count FROM information_schema.tables
       WHERE table_schema=$1 AND table_name IN (
        'adsense_oauth_connections','adsense_site_snapshots','adsense_report_snapshots',
        'editorial_monetization_observations','editorial_monetization_cohorts',
        'editorial_monetization_learning_consents','editorial_monetization_cohort_members',
        'editorial_adsense_assistance_consents'
       )`,
      [schema]
    );
    assert.equal(tables.rows[0].count,8);
  } finally {
    try { await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { client.release(); await pool.end(); }
  }
});
