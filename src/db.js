import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { buildDatabaseConnectionString } from './database-connection.js';

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não configurada.');

const connectionString = buildDatabaseConnectionString(process.env.DATABASE_URL, {
  production: process.env.NODE_ENV === 'production'
});

export const pool = new Pool({
  connectionString,
  max: 10,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000
});

/**
 * Explicit migration runner. It is never called by the web-service startup.
 * Each migration is applied once, under an advisory lock and in its own transaction.
 */
export async function getMigrationPlan() {
  const directory = path.join(process.cwd(), 'db/migrations');
  const all = (await fs.readdir(directory))
    .filter(file => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
    .sort();
  const ledger = await pool.query(
    `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ready`
  );
  if (!ledger.rows[0]?.ready) {
    return { all, applied: [], pending: all, ledgerReady: false };
  }
  const result = await pool.query('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(result.rows.map(row => row.filename));
  return {
    all,
    applied: all.filter(file => appliedSet.has(file)),
    pending: all.filter(file => !appliedSet.has(file)),
    ledgerReady: true
  };
}

export async function migrate({ only = null } = {}) {
  const directory = path.join(process.cwd(), 'db/migrations');
  const allFiles = (await fs.readdir(directory))
    .filter(file => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
    .sort();
  const requestedFiles = only === null ? allFiles : (Array.isArray(only) ? only : [only]);
  if (only !== null && (
    requestedFiles.length === 0 ||
    requestedFiles.some(file =>
      typeof file !== 'string' ||
      !/^\d+_[a-z0-9_-]+\.sql$/i.test(file) ||
      !allFiles.includes(file)
    ) ||
    new Set(requestedFiles).size !== requestedFiles.length
  )) {
    throw new Error('Lista de migrations inválida ou contém arquivo inexistente/duplicado.');
  }
  const files = requestedFiles;
  const client = await pool.connect();
  const applied = [];

  try {
    await client.query('SELECT pg_advisory_lock($1)', [7319052026]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

    for (const file of files) {
      const prior = await client.query(
        'SELECT 1 FROM schema_migrations WHERE filename=$1',
        [file]
      );
      if (prior.rowCount) continue;

      const sql = await fs.readFile(path.join(directory, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations(filename) VALUES($1)',
          [file]
        );
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} falhou: ${error.message}`, { cause: error });
      }
    }
    return { applied, count: applied.length };
  } finally {
    try { await client.query('SELECT pg_advisory_unlock($1)', [7319052026]); }
    finally { client.release(); }
  }
}

export async function query(text, params = []) {
  return pool.query(text, params);
}
