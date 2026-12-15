import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createAutoApplyQueueRouter } from '../src/auto-apply-queue.js';
import { createProposalBackupIntegrityFields } from '../src/proposal-backup-integrity.js';

async function withServer(query, run) {
  const app = express();
  app.use(express.json());
  app.use(createAutoApplyQueueRouter({
    query,
    pool: { connect: async () => ({ query, release() {} }) },
    currentUser: (req, _res, next) => { req.user = { id: 7 }; next(); },
    requireCsrf: (_req, _res, next) => next()
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { return await run('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}

function validBackup(id = 31) {
  const previous_html = '<p>Original content</p>';
  const proposed_html = '<p>Corrected content</p>';
  const hashes = createProposalBackupIntegrityFields(previous_html, proposed_html);
  return {
    id, user_id: 7, document_id: 19, blog_id: 11,
    previous_html, proposed_html,
    previous_html_sha256: hashes.previousHtmlSha256,
    proposed_html_sha256: hashes.proposedHtmlSha256,
    integrity_version: hashes.integrityVersion,
    status: 'pending'
  };
}

test('article and page proposals can only be scheduled with a valid owned pending backup in the selected blog', async () => {
  for (const type of ['article', 'page']) {
    const calls = [];
    const query = async (sql, values = []) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [validBackup()] };
      if (sql.includes('INSERT INTO editorial_auto_apply_jobs')) return {
        rowCount: 1, rows: [{ id: 91, status: 'scheduled', due_at: '2026-12-15T18:35:00Z' }]
      };
      return { rowCount: 1, rows: [] };
    };
    await withServer(query, async base => {
      const response = await fetch(base + '/' + type + '/31/schedule', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: '19' })
      });
      const body = await response.json();
      assert.equal(response.status, 201);
      assert.equal(body.job.status, 'scheduled');
      assert.equal(body.job.id, 91);
      assert.match(body.message, /cinco minutos/);
    });
    const select = calls.find(call => call.sql.includes('SELECT pb.*'));
    assert.match(select.sql, /editorial_selected_blogs/);
    assert.match(select.sql, /pb.status='pending'/);
    assert.deepEqual(select.values, ['31', '19', 7]);
    const insert = calls.find(call => call.sql.includes('INSERT INTO editorial_auto_apply_jobs'));
    assert.match(insert.sql, /now\(\)\+interval '5 minutes'/);
    assert.deepEqual(insert.values.slice(0, 5), [7, 11, type, '19', '31']);
    assert.ok(calls.some(call => call.sql.includes("'proposal_auto_apply_scheduled'")));
    assert.ok(calls.some(call => call.sql === 'BEGIN'));
    assert.ok(calls.some(call => call.sql === 'COMMIT'));
  }
});

test('queue refuses a backup whose SHA-256 integrity no longer matches', async () => {
  const calls = [];
  const backup = validBackup();
  backup.proposed_html = '<p>Tampered after backup</p>';
  const query = async (sql) => {
    calls.push(sql);
    if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [backup] };
    return { rowCount: 1, rows: [] };
  };
  await withServer(query, async base => {
    const response = await fetch(base + '/article/31/schedule', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId: '19' })
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'proposal_backup_integrity_invalid');
  });
  assert.equal(calls.some(sql => sql.includes('INSERT INTO editorial_auto_apply_jobs')), false);
});

test('cancel endpoint changes only the requesting user scheduled job', async () => {
  let updateSql = '';
  let updateValues = [];
  const query = async (sql, values = []) => {
    if (sql.includes('UPDATE editorial_auto_apply_jobs')) {
      updateSql = sql; updateValues = values;
      return { rowCount: 1, rows: [{ id: 91, status: 'cancelled' }] };
    }
    return { rowCount: 1, rows: [] };
  };
  await withServer(query, async base => {
    const response = await fetch(base + '/91/cancel', { method: 'POST' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).job.status, 'cancelled');
  });
  assert.match(updateSql, /user_id=\$2 AND status='scheduled'/);
  assert.match(updateSql, /cancelled_at=now\(\)/);
  assert.deepEqual(updateValues, ['91', 7]);
  assert.ok(updateSql.includes("status='scheduled'"));
});

test('cancel endpoint refuses jobs already claimed or owned by another user', async () => {
  const query = async sql => sql.includes('UPDATE editorial_auto_apply_jobs')
    ? { rowCount: 0, rows: [] }
    : { rowCount: 1, rows: [] };
  await withServer(query, async base => {
    const response = await fetch(base + '/91/cancel', { method: 'POST' });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, 'auto_apply_not_cancellable');
  });
});

test('queue status endpoint scopes results to the signed-in user and selected blogs', async () => {
  let captured = null;
  const query = async (sql, values = []) => {
    captured = { sql, values };
    return { rowCount: 1, rows: [{ id: 91, document_type: 'page', document_id: '19', status: 'applied' }] };
  };
  await withServer(query, async base => {
    const response = await fetch(base + '/?documentType=page&documentId=19');
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.jobs[0].status, 'applied');
  });
  assert.match(captured.sql, /user_id=\$1/);
  assert.match(captured.sql, /editorial_selected_blogs/);
  assert.deepEqual(captured.values, [7, 'page', '19']);
});

test('queue schedule rolls back the new job if its audit event cannot be recorded', async () => {
  const calls = [];
  const query = async (sql) => {
    calls.push(sql);
    if (sql.includes('SELECT pb.*')) return { rowCount: 1, rows: [validBackup()] };
    if (sql.includes('INSERT INTO editorial_auto_apply_jobs')) return { rowCount: 1, rows: [{ id: 92, status: 'scheduled' }] };
    if (sql.includes('INSERT INTO audit_events')) throw new Error('audit store unavailable');
    return { rowCount: 1, rows: [] };
  };
  await withServer(query, async base => {
    const response = await fetch(base + '/article/31/schedule', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId: '19' })
    });
    assert.equal(response.status, 500);
  });
  assert.ok(calls.includes('BEGIN'));
  assert.ok(calls.some(sql => sql.includes('INSERT INTO editorial_auto_apply_jobs')));
  assert.ok(calls.includes('ROLLBACK'));
  assert.equal(calls.includes('COMMIT'), false);
});
