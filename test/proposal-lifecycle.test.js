import test from 'node:test';
import assert from 'node:assert/strict';
import {
  transitionProposalStatus,
  proposalTransitions
} from '../src/proposal-lifecycle.js';

function fakeDb({ rowCount = 1 } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      return { rowCount, rows: rowCount ? [{ id: params[1] }] : [] };
    }
  };
}

test('allows only the six guarded in-flight lifecycle transitions', () => {
  assert.deepEqual(new Set(proposalTransitions), new Set([
    'pending:applying',
    'applying:pending',
    'applying:applied',
    'applied:restoring',
    'restoring:applied',
    'restoring:restored'
  ]));
});

test('claims a pending proposal with a compare-and-set update', async () => {
  const db = fakeDb();
  const changed = await transitionProposalStatus(db, {
    id: 42,
    userId: 7,
    expectedStatus: 'pending',
    nextStatus: 'applying'
  });

  assert.equal(changed, true);
  assert.deepEqual(db.calls[0].params, ['applying', 42, 7, 'pending']);
  assert.match(db.calls[0].sql, /AND status=\$4/);
  assert.match(db.calls[0].sql, /RETURNING id/);
});

test('a second concurrent claimant receives false when status already changed', async () => {
  const db = fakeDb({ rowCount: 0 });
  const changed = await transitionProposalStatus(db, {
    id: 42,
    userId: 7,
    expectedStatus: 'pending',
    nextStatus: 'applying'
  });

  assert.equal(changed, false);
});

test('completion requires the exact in-flight status', async () => {
  const db = fakeDb();
  const changed = await transitionProposalStatus(db, {
    id: 42,
    userId: 7,
    expectedStatus: 'applying',
    nextStatus: 'applied'
  });

  assert.equal(changed, true);
  assert.deepEqual(db.calls[0].params, ['applied', 42, 7, 'applying']);
});

test('rejects invalid and terminal-state transitions before touching the database', async () => {
  const db = fakeDb();
  await assert.rejects(
    transitionProposalStatus(db, {
      id: 42, userId: 7, expectedStatus: 'pending', nextStatus: 'applied'
    }),
    /Invalid proposal status transition/
  );
  await assert.rejects(
    transitionProposalStatus(db, {
      id: 42, userId: 7, expectedStatus: 'restored', nextStatus: 'pending'
    }),
    /Invalid proposal status transition/
  );
  assert.equal(db.calls.length, 0);
});

test('supports restoring an applied proposal only once', async () => {
  const db = fakeDb({ rowCount: 0 });
  const changed = await transitionProposalStatus(db, {
    id: 42,
    userId: 7,
    expectedStatus: 'applied',
    nextStatus: 'restoring'
  });
  assert.equal(changed, false);
  assert.deepEqual(db.calls[0].params, ['restoring', 42, 7, 'applied']);
});


test('compares remote Blogger HTML with the protected proposal version using hashes', async () => {
  const { compareProposalRemoteHtml } = await import('../src/proposal-lifecycle.js');
  const match = compareProposalRemoteHtml('<p>Original</p>', '<p>Original</p>');
  assert.equal(match.matches, true);
  assert.equal(match.reason, null);
  assert.match(match.remoteHash, /^[a-f0-9]{64}$/);
  assert.equal(match.remoteHash, match.expectedHash);
});

test('fails closed when remote Blogger HTML differs from the protected proposal version', async () => {
  const { compareProposalRemoteHtml } = await import('../src/proposal-lifecycle.js');
  const mismatch = compareProposalRemoteHtml('<p>Edited elsewhere</p>', '<p>Original</p>');
  assert.equal(mismatch.matches, false);
  assert.equal(mismatch.reason, 'content_mismatch');
  assert.notEqual(mismatch.remoteHash, mismatch.expectedHash);
});

test('fails closed when Blogger content is unavailable or malformed', async () => {
  const { compareProposalRemoteHtml } = await import('../src/proposal-lifecycle.js');
  for (const remote of [null, undefined, 42]) {
    const result = compareProposalRemoteHtml(remote, '<p>Original</p>');
    assert.equal(result.matches, false);
    assert.equal(result.reason, 'content_unavailable');
    assert.equal(result.remoteHash, null);
  }
});


test('article approval must use five-minute queue while restore verifies backup integrity', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
  const approve = source.slice(source.indexOf("'/proposals/:id/approve'"), source.indexOf("'/proposals/:id/restore'"));
  const restore = source.slice(source.indexOf("'/proposals/:id/restore'"));
  assert.match(approve, /five_minute_schedule_required/);
  assert.doesNotMatch(approve, /updatePost\(/);
  assert.ok(restore.indexOf('verifyProposalBackupIntegrity(row)') < restore.indexOf('updatePost('));
  assert.match(restore, /proposal_backup_integrity_unverified/);
});


test('saving an article proposal revalidates active-blog identity and live Blogger HTML', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = source.indexOf("'/posts/:postId/proposals'");
  const end = source.indexOf('/*\n * ============================================================\n * RECÁLCULO DAS CONTAGENS', start);
  const route = source.slice(start, end);
  assert.ok(route.includes('JOIN editorial_selected_blogs selected'));
  assert.ok(route.includes('authForUser(req.user.id)'));
  assert.ok(route.includes('getPost(auth, post.blogger_blog_id, post.blogger_post_id)'));
  assert.ok(route.includes('post_identity_mismatch'));
  assert.ok(route.includes('compareProposalRemoteHtml(live.content || \'\', post.content_html || \'\')'));
  assert.ok(route.includes('post_sync_stale'));
});
