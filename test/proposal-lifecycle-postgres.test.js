import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { transitionProposalStatus } from '../src/proposal-lifecycle.js';

const databaseUrl = process.env.PROPOSAL_CONCURRENCY_TEST_DATABASE_URL;

test('PostgreSQL permits exactly one simultaneous claimant across independent connections', {
  skip: !databaseUrl && 'PROPOSAL_CONCURRENCY_TEST_DATABASE_URL is not configured'
}, async () => {
  const { Pool } = pg;
  const pool = new Pool({ connectionString: databaseUrl, max: 3 });
  const schema = `proposal_race_${randomUUID().replaceAll('-', '')}`;
  const admin = await pool.connect();
  let first;
  let second;

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.query(`SET search_path TO "${schema}"`);
    await admin.query(`
      CREATE TABLE post_backups (
        id BIGINT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        status TEXT NOT NULL
      )
    `);
    await admin.query(
      'INSERT INTO post_backups (id, user_id, status) VALUES ($1, $2, $3)',
      [9001, 77, 'pending']
    );

    first = await pool.connect();
    second = await pool.connect();
    await Promise.all([
      first.query(`SET search_path TO "${schema}"`),
      second.query(`SET search_path TO "${schema}"`)
    ]);

    const claim = db => transitionProposalStatus(db, {
      id: 9001,
      userId: 77,
      expectedStatus: 'pending',
      nextStatus: 'applying'
    });

    const outcomes = await Promise.all([claim(first), claim(second)]);
    assert.deepEqual(outcomes.sort(), [false, true]);

    const state = await admin.query('SELECT status FROM post_backups WHERE id=$1', [9001]);
    assert.equal(state.rows[0].status, 'applying');

    // A retry after the winner must not claim the same proposal again.
    assert.equal(await claim(first), false);
    const finalState = await admin.query('SELECT status FROM post_backups WHERE id=$1', [9001]);
    assert.equal(finalState.rows[0].status, 'applying');
  } finally {
    first?.release();
    second?.release();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      admin.release();
      await pool.end();
    }
  }
});
