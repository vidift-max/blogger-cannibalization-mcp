import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import archiver from 'archiver';
import { createHash } from 'node:crypto';
import { validateExportArchive } from '../src/export-archive-validator.js';

const source = readFileSync(new URL('../src/data-export.js', import.meta.url), 'utf8');

test('database export scopes every table to the authenticated owner', () => {
  assert.ok(source.includes("app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3'"));
  for (const table of ['blogs', 'posts', 'pages', 'post_backups', 'analysis_runs', 'sync_runs', 'audit_events', 'correction_batches']) {
    assert.ok(source.includes(`${table}: 'SELECT * FROM ${table} WHERE user_id=$1 AND id>$2`), `${table} query must be owner-scoped`);
  }
  assert.ok(source.includes('JOIN correction_batches batch ON batch.id=item.batch_id'));
  assert.ok(source.includes('WHERE batch.user_id=$1 AND item.id>$2'));
});

test('database export excludes credentials and uses a consistent read-only snapshot', () => {
  assert.ok(source.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.ok(source.includes("oauth_tokens: 'Google OAuth tokens are intentionally omitted"));
  assert.ok(source.includes("user_sessions: 'Active sessions and CSRF hashes are intentionally omitted"));
  assert.ok(!source.includes('SELECT * FROM oauth_tokens'));
  assert.ok(!source.includes('SELECT * FROM user_sessions'));
});

test('export bounds memory, limits concurrent work, and writes to disk before responding', () => {
  assert.ok(source.includes('const PAGE_SIZE = 1'));
  assert.ok(source.includes('zlib: { level: 1 }'));
  assert.ok(source.includes('let exportInProgress = false'));
  assert.ok(source.includes('export_already_in_progress'));
  assert.ok(source.includes('MAX_ARCHIVE_BYTES'));
  assert.ok(source.includes('mkdtemp'));
  assert.ok(source.includes('createWriteStream(archivePath'));
  assert.ok(source.includes('await validateExportArchive(archivePath)'));
  assert.ok(source.indexOf('await validateExportArchive(archivePath)') < source.indexOf("res.setHeader('Content-Type', 'application/zip')"));
  assert.ok(source.includes('Content-Length'));
  assert.ok(source.includes('X-Export-Validated'));
});


test('export query map covers every non-credential application table in migrations', () => {
  const migrations = [
    readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8'),
    readFileSync(new URL('../db/migrations/002_editorial_sync.sql', import.meta.url), 'utf8')
  ].join('\\n');
  const declared = [...migrations.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/gi)]
    .map(match => match[1])
    .filter(table => !['oauth_tokens', 'user_sessions'].includes(table));
  const queryKeys = [...source.matchAll(/^  ([a-z_]+):/gm)].map(match => match[1]);
  assert.deepEqual([...queryKeys].sort(), [...declared].sort());
});

async function makeArchive(directory, entries) {
  const path = join(directory, 'fixture.zip');
  const archive = archiver('zip', { zlib: { level: 1 } });
  const output = createWriteStream(path);
  archive.pipe(output);
  const outputDone = finished(output);
  for (const [name, value] of entries) archive.append(value, { name });
  await archive.finalize();
  await outputDone;
  return path;
}

function fixtureEntries({ checksumOverride } = {}) {
  const row = JSON.stringify({ id: 1, title: 'safe test row' }) + String.fromCharCode(10);
  const hash = createHash('sha256').update(row).digest('hex');
  return [
    ['manifest.json', JSON.stringify({
      format: 'blogger-database-export',
      version: 1,
      tables: ['blogs'],
      excluded: { oauth_tokens: 'excluded', user_sessions: 'excluded', schema_migrations: 'excluded' }
    })],
    ['schema-columns.json', '[]'],
    ['data/blogs.jsonl', row],
    ['row-counts.json', JSON.stringify({
      row_counts: { blogs: 1 },
      table_checksums: { blogs: { sha256: checksumOverride || hash, bytes: Buffer.byteLength(row) } },
      total_rows: 1
    })]
  ];
}

test('completed ZIP passes central-directory, table-count, byte-count and SHA-256 validation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries());
    assert.deepEqual(await validateExportArchive(path), { tables: 1, totalRows: 1 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('ZIP with a mismatched table checksum is rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries({ checksumOverride: '0'.repeat(64) }));
    await assert.rejects(validateExportArchive(path), /export_table_integrity_failed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('truncated ZIP without a complete central directory is rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries());
    const bytes = readFileSync(path);
    await writeFile(path, bytes.subarray(0, bytes.length - 22));
    await assert.rejects(validateExportArchive(path));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('legacy Render export uses a separate optional connection and same owner authorization', () => {
  assert.ok(source.includes('process.env.LEGACY_DATABASE_URL'));
  assert.ok(source.includes("dataExportRouter.get('/legacy-download', authorizeExport"));
  assert.ok(source.includes('streamDatabaseExport(req, res, next, legacyPool)'));
  assert.ok(source.includes('legacy_export_not_configured'));
  assert.ok(source.includes('streamDatabaseExport(req, res, next, pool)'));
});

test('manifest records database identity, PostgreSQL version, read-only snapshot and sequence state', () => {
  assert.ok(source.includes("current_database() AS database_name"));
  assert.ok(source.includes("current_setting('server_version') AS postgres_version"));
  assert.ok(source.includes("current_setting('transaction_isolation') AS transaction_isolation"));
  assert.ok(source.includes("current_setting('transaction_read_only') AS transaction_read_only"));
  assert.ok(source.includes('snapshot_consistency:'));
  assert.ok(source.includes('snapshot_consistency_scope:'));
  assert.ok(source.includes('sequencesCapturedAt'));
  assert.ok(source.includes('sequences_captured_at: sequencesCapturedAt'));
  assert.ok(source.includes('sequence_state_is_transactional: false'));
  assert.ok(source.includes('sequences: sequenceInfo.rows'));
  assert.ok(source.includes('JOIN pg_sequences'));
  assert.ok(source.includes('pg_depend'));
});
