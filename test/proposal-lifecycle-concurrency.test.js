import test from 'node:test';
import assert from 'node:assert/strict';
import { transitionProposalStatus } from '../src/proposal-lifecycle.js';

function concurrentDb(initialRows) {
  const rows = new Map(initialRows.map(row => [String(row.id), { ...row }]));
  const calls = [];

  return {
    rows,
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      // Model the atomic UPDATE ... WHERE user_id=? AND status=? predicate.
      // The state comparison and write happen in one synchronous critical section,
      // matching PostgreSQL's compare-and-set behavior for this statement.
      const [nextStatus, id, userId, expectedStatus] = params;
      const row = rows.get(String(id));
      if (!row || String(row.user_id) !== String(userId) ||
          row.status !== expectedStatus) {
        return { rowCount: 0, rows: [] };
      }
      row.status = nextStatus;
      return { rowCount: 1, rows: [{ id }] };
    }
  };
}

test('two simultaneous claims for one proposal have exactly one winner', async () => {
  const db = concurrentDb([{ id: 51, user_id: 7, status: 'pending' }]);
  const claim = () => transitionProposalStatus(db, {
    id: 51,
    userId: 7,
    expectedStatus: 'pending',
    nextStatus: 'applying'
  });

  const results = await Promise.all([claim(), claim()]);

  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(db.rows.get('51').status, 'applying');
  assert.equal(db.calls.length, 2);
  assert.ok(db.calls.every(call => /WHERE id=\$2 AND user_id=\$3 AND status=\$4/.test(call.sql)));
});

test('a different account cannot claim another account proposal', async () => {
  const db = concurrentDb([{ id: 52, user_id: 7, status: 'pending' }]);
  const claimed = await transitionProposalStatus(db, {
    id: 52,
    userId: 99,
    expectedStatus: 'pending',
    nextStatus: 'applying'
  });

  assert.equal(claimed, false);
  assert.equal(db.rows.get('52').status, 'pending');
});

test('a retry after a successful claim cannot repeat the transition', async () => {
  const db = concurrentDb([{ id: 53, user_id: 7, status: 'pending' }]);
  const input = {
    id: 53,
    userId: 7,
    expectedStatus: 'pending',
    nextStatus: 'applying'
  };

  assert.equal(await transitionProposalStatus(db, input), true);
  assert.equal(await transitionProposalStatus(db, input), false);
  assert.equal(db.rows.get('53').status, 'applying');
});
