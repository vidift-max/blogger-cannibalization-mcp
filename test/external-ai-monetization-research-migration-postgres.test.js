import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const databaseUrl = process.env.EXTERNAL_AI_RESEARCH_MIGRATION_TEST_DATABASE_URL;

test('runs migration 049 on isolated PostgreSQL schema and enforces tenant, review and provenance constraints', {
  skip: !databaseUrl && 'EXTERNAL_AI_RESEARCH_MIGRATION_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Pool } = pg;
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const schema = `external_ai_research_${randomUUID().replaceAll('-', '')}`;
  const admin = await pool.connect();
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.query(`SET search_path TO "${schema}"`);
    await admin.query(`
      CREATE TABLE app_users (
        id BIGINT PRIMARY KEY,
        google_sub TEXT NOT NULL UNIQUE
      );
      CREATE TABLE blogs (
        id BIGINT PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
        blogger_blog_id TEXT NOT NULL,
        UNIQUE(id,user_id),
        UNIQUE(user_id,blogger_blog_id)
      );
      INSERT INTO app_users(id,google_sub) VALUES (11,'owner-a'),(22,'owner-b');
      INSERT INTO blogs(id,user_id,blogger_blog_id)
        VALUES (101,11,'blog-a'),(202,22,'blog-b');
    `);
    const migration = await readFile(
      new URL('../db/migrations/049_external_ai_monetization_research.sql', import.meta.url),
      'utf8'
    );
    await admin.query(migration);

    const jobId = randomUUID();
    await admin.query(
      `INSERT INTO external_ai_monetization_research_jobs
       (id,user_id,blog_id,question) VALUES ($1,11,101,$2)`,
      [jobId,'Quais fatores editoriais aparecem em casos públicos de aprovação AdSense?']
    );

    await assert.rejects(
      admin.query(
        `INSERT INTO external_ai_monetization_research_jobs
         (id,user_id,blog_id,question) VALUES ($1,11,202,$2)`,
        [randomUUID(),'Tentativa de vincular um blog de outro usuário']
      ),
      error => error.code === '23503'
    );

    const caseId = randomUUID();
    const base = [
      caseId, jobId, 11, 101, 'https://example.org/case',
      'Caso público documentado', 'public_case', 'anthropic_claude',
      'approved', 'Resumo público com evidências suficientes para revisão administrativa.'
    ];
    await admin.query(
      `INSERT INTO external_ai_monetization_cases
       (id,research_job_id,submitted_by_user_id,submitted_for_blog_id,source_url,
        source_title,source_type,ai_provider,reported_result,evidence_summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      base
    );

    await assert.rejects(
      admin.query(
        `INSERT INTO external_ai_monetization_cases
         (id,submitted_by_user_id,submitted_for_blog_id,source_url,source_title,
          source_type,ai_provider,reported_result,evidence_summary)
         VALUES ($1,11,101,'https://example.org/case','Caso sem revisão',
          'public_case','openai_chatgpt','approved','Resumo válido, mas sem aprovação administrativa.')`,
        [randomUUID()]
      ),
      error => error.code === '23514'
    );

    await assert.rejects(
      admin.query(
        `INSERT INTO external_ai_monetization_cases
         (id,submitted_by_user_id,submitted_for_blog_id,source_url,source_title,
          source_type,ai_provider,reported_result,article_count,evidence_summary)
         VALUES ($1,11,101,'https://example.org/case','Contagem sem base',
          'public_case','openai_chatgpt','unknown',12,'Resumo válido com informação insuficiente.')`,
        [randomUUID()]
      ),
      error => error.code === '23514'
    );

    await assert.rejects(
      admin.query(
        `INSERT INTO external_ai_monetization_cases
         (id,research_job_id,submitted_by_user_id,submitted_for_blog_id,source_url,
          source_title,source_type,ai_provider,reported_result,evidence_summary)
         VALUES ($1,$2,11,101,'https://example.org/case','Job de outro tenant',
          'public_case','anthropic_claude','unknown','Resumo válido para testar vínculo entre tenants.')`,
        [randomUUID(), randomUUID()]
      ),
      error => error.code === '23503'
    );

    const approvedBefore = await admin.query(
      'SELECT count(*)::int AS count FROM external_ai_monetization_approved_findings'
    );
    assert.equal(approvedBefore.rows[0].count, 0);

    await admin.query(
      `UPDATE external_ai_monetization_cases
       SET review_status='approved',reviewer_user_id=22,reviewed_at=now()
       WHERE id=$1`,
      [caseId]
    );
    const approved = await admin.query(
      'SELECT * FROM external_ai_monetization_approved_findings WHERE id=$1',
      [caseId]
    );
    assert.equal(approved.rowCount, 1);
    for (const privateField of [
      'submitted_by_user_id','submitted_for_blog_id','research_job_id','reviewer_user_id'
    ]) assert.equal(Object.hasOwn(approved.rows[0], privateField), false);

    const indexes = await admin.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname=$1 AND tablename IN
       ('external_ai_monetization_research_jobs','external_ai_monetization_cases')`,
      [schema]
    );
    const names = new Set(indexes.rows.map(row => row.indexname));
    assert.ok(names.has('external_ai_research_jobs_tenant_idx'));
    assert.ok(names.has('external_ai_monetization_cases_review_idx'));
    assert.ok(names.has('external_ai_monetization_cases_tenant_idx'));
    assert.ok(names.has('external_ai_monetization_cases_job_idx'));
  } finally {
    try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally {
      admin.release();
      await pool.end();
    }
  }
});
