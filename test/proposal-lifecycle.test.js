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
