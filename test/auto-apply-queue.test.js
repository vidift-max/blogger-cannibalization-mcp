import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { processDueAutoApplyJobs } from '../src/auto-apply-processor.js';

const migration = readFileSync(new URL('../db/migrations/031_editorial_auto_apply_queue.sql', import.meta.url), 'utf8');
const queueSource = readFileSync(new URL('../src/auto-apply-queue.js', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../public/professional-audit.html', import.meta.url), 'utf8');
const workerSource = readFileSync(new URL('../cloudflare/editorial-sync/wrangler.toml', import.meta.url), 'utf8');

test('queue schema persists ownership, five-minute delay, cancellation and due index', () => {
  assert.match(migration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(migration, /due_at >= approved_at \+ interval '5 minutes'/);
  assert.match(migration, /WHERE status='scheduled'/);
  assert.match(migration, /status IN \('scheduled','applying'\)/);
  assert.match(queueSource, /SET status='cancelled',cancelled_at=now\(\)/);
});

test('approval UI starts unchecked and uses server schedule and cancellation endpoints', () => {
  assert.match(pageSource, /approvalCheckbox\.checked=false/);
  assert.match(pageSource, /\/auto-apply\//);
  assert.match(pageSource, /Cancelar edição agendada/);
  assert.match(pageSource, /Tempo restante:/);
  assert.match(pageSource, /O servidor mantém o agendamento/);
});

test('Cloudflare Free cron runs processor each minute and preserves daily sync', () => {
  assert.match(workerSource, /"\* \* \* \* \*"/);
  assert.match(workerSource, /"17 8 \* \* \*"/);
});

test('processor exits cleanly when there are no due jobs', async () => {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('SELECT * FROM editorial_auto_apply_jobs')) return { rowCount: 0, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  const pool = { async connect() { return client; } };
  const result = await processDueAutoApplyJobs({
    pool, query: async () => ({ rowCount: 0, rows: [] }),
    authForUser: async () => { throw new Error('must not be called'); },
    getPost: async () => null, updatePost: async () => {},
    getPage: async () => null, updatePage: async () => {}, stripHtml: value => value
  });
  assert.deepEqual(result, { claimed: 0, applied: 0, blocked: 0, failed: 0, uncertain: 0 });
  assert.ok(statements.some(sql => /LIMIT 1 FOR UPDATE SKIP LOCKED/.test(sql)));
});
