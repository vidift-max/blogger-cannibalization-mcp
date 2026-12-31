import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql=await readFile(new URL('../db/migrations/049_external_ai_monetization_research.sql',import.meta.url),'utf8');

test('external AI research migration keeps research jobs and submissions tenant-bound',()=>{
  assert.match(sql,/FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(sql,/FOREIGN KEY \(submitted_for_blog_id,submitted_by_user_id\)\s+REFERENCES blogs\(id,user_id\)/);
  assert.match(sql,/FOREIGN KEY \(research_job_id,submitted_by_user_id,submitted_for_blog_id\)\s+REFERENCES external_ai_monetization_research_jobs\(id,user_id,blog_id\)/);
});

test('external cases require evidence provenance and never auto-approve',()=>{
  assert.match(sql,/review_status TEXT NOT NULL DEFAULT 'pending_review'/);
  assert.match(sql,/reviewer_user_id IS NOT NULL AND reviewed_at IS NOT NULL/);
  assert.match(sql,/article_count IS NULL OR \(article_count_basis IS NOT NULL/);
  assert.match(sql,/source_type='voluntary_submission'/);
  assert.match(sql,/WHERE review_status='approved'/);
  assert.doesNotMatch(sql,/DEFAULT 'approved'/);
});

test('approved findings view omits submitter and tenant identifiers',()=>{
  const view=sql.slice(sql.indexOf('CREATE VIEW external_ai_monetization_approved_findings'));
  assert.match(view,/WHERE review_status='approved'/);
  assert.doesNotMatch(view,/submitted_by_user_id|submitted_for_blog_id|research_job_id|reviewer_user_id/);
});
