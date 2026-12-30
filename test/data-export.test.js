import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import { createHash } from 'node:crypto';
import { validateExportArchive, updateCrc32 } from '../src/export-archive-validator.js';

const source = readFileSync(new URL('../src/data-export.js', import.meta.url), 'utf8');

test('database export scopes every table to the authenticated owner', () => {
  assert.ok(source.includes("app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3'"));
  for (const table of ['blogs', 'posts', 'pages', 'post_backups', 'analysis_runs', 'sync_runs', 'audit_events', 'correction_batches']) {
    assert.ok(source.includes(`${table}: 'SELECT * FROM ${table} WHERE user_id=$1 AND id>$2`), `${table} query must be owner-scoped`);
  }
  assert.ok(source.includes("correction_batch_items: 'SELECT * FROM correction_batch_items WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3'"));
});

test('export manifest explicitly identifies the tenant-scoped data-only backup scope', () => {
  assert.ok(source.includes("export_scope: 'authorized_user_application_data_only'"));
});

test('database export excludes credentials and uses a consistent read-only snapshot', () => {
  assert.ok(source.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.ok(source.includes("oauth_tokens: 'Google OAuth tokens are intentionally omitted"));
  assert.ok(source.includes("user_sessions: 'Active sessions and CSRF hashes are intentionally omitted"));
  assert.ok(!source.includes('SELECT * FROM oauth_tokens'));
  assert.ok(!source.includes('SELECT * FROM user_sessions'));
});

test('export bounds memory, limits concurrent work, and writes to disk before responding', () => {
  assert.ok(source.includes('const PAGE_SIZE = 10'));
  assert.ok(source.includes('for (const row of result.rows)'));
  assert.ok(source.includes("logExportProgress('validation_started')"));
  assert.ok(source.includes("logExportProgress('validation_completed', validation)"));
  assert.ok(source.includes('zlib: { level: 1 }'));
  assert.ok(source.includes('let exportInProgress = false'));
  assert.ok(source.includes('export_already_in_progress'));
  assert.ok(source.includes("res.setHeader('Retry-After', '15')"));
  assert.ok(source.includes('retry_after_seconds: 15'));
  assert.ok(source.includes('MAX_ARCHIVE_BYTES'));
  assert.ok(source.includes('mkdtemp'));
  assert.ok(source.includes('createWriteStream(archivePath'));
  assert.ok(source.includes('await validateExportArchive(archivePath, {'));
  assert.ok(source.indexOf('await validateExportArchive(archivePath, {') < source.indexOf("res.setHeader('Content-Type', 'application/zip')"));
  assert.ok(source.includes('Content-Length'));
  assert.ok(source.includes('X-Export-Validated'));
});


test('export query map covers every user-owned application table from all migrations and fails closed on unknown tables', () => {
  const migrationDirectory = new URL('../db/migrations/', import.meta.url);
  const migrations = readdirSync(migrationDirectory)
    .filter(name => /^\d+_.*\.sql$/.test(name))
    .map(name => readFileSync(new URL(name, migrationDirectory), 'utf8'))
    .join('\\n');
  const declared = [...migrations.matchAll(/CREATE TABLE(?: IF NOT EXISTS)? ([a-z][a-z0-9_]*)/gi)]
    .map(match => match[1]);
  const excluded = [
    'oauth_tokens', 'user_sessions', 'schema_migrations',
    'editorial_mcp_access_tokens', 'editorial_mcp_refresh_tokens',
    'editorial_mcp_authorization_codes', 'editorial_mcp_authorization_requests',
    'editorial_mcp_clients', 'oauth_pending_states', 'editorial_intelligence_knowledge', 'adsense_oauth_connections', 'editorial_monetization_cohorts', 'editorial_monetization_cohort_members', 'guided_layout_capture_reservations', 'guided_layout_capture_companion_tokens', 'guided_layout_capture_companion_controls'
  ];
  const expected = [...new Set(declared)].filter(table => !excluded.includes(table)).sort();
  const queryKeys = [...source.matchAll(/^  ([a-z][a-z0-9_]*):/gm)].map(match => match[1]).sort();
  assert.deepEqual(queryKeys, expected);
  assert.ok(source.includes('export_unmapped_application_tables'));
  for (const table of expected) {
    if (['editorial_blog_profiles', 'editorial_mcp_user_settings', 'editorial_selected_blogs', 'indexing_recovery_settings', 'guided_layout_captures', 'guided_layout_mission_progress', 'guided_layout_capture_runs', 'guided_layout_capture_run_progress', 'guided_layout_capture_mission_validations', 'editorial_monetization_learning_consents', 'editorial_adsense_assistance_consents', 'editorial_monetization_observations'].includes(table)) {
      assert.ok(source.includes(table + ": 'SELECT * FROM " + table + ' WHERE user_id=$1 ORDER BY'), table + ' must be owner-scoped and offset-paginated');
    } else if (table === 'app_users') {
      assert.ok(source.includes("app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3'"));
    } else {
      assert.ok(source.includes(table + ": 'SELECT * FROM " + table + ' WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3\''), table + ' must be owner-scoped and id-paginated');
    }
  }
});

async function makeArchive(directory, entries, { store = false } = {}) {
  const path = join(directory, 'fixture.zip');
  const archive = new ZipArchive(store ? { store: true } : { zlib: { level: 1 } });
  const output = createWriteStream(path);
  archive.pipe(output);
  const outputDone = finished(output);
  for (const [name, value] of entries) archive.append(value, { name });
  await archive.finalize();
  await outputDone;
  return path;
}

function fixtureEntries({ table = 'blogs', checksumOverride, rowValue = { id: 1, title: 'safe test row' }, rawRow, sequenceOverride = [] } = {}) {
  const row = rawRow ?? (JSON.stringify(rowValue) + String.fromCharCode(10));
  const hash = createHash('sha256').update(row).digest('hex');
  const rowCount = row.split(String.fromCharCode(10)).filter(Boolean).length;
  return [
    ['manifest.json', JSON.stringify({
      format: 'blogger-database-export',
      version: 1,
      tables: [table],
      export_scope: 'authorized_user_application_data_only',
      source: {
        database_name: 'fixture_db',
        postgres_version: '18.6',
        transaction_isolation: 'repeatable read',
        transaction_read_only: true,
        snapshot_consistency: true
      },
      sequence_state_is_transactional: false,
      sequence_state_fields: ['last_value', 'is_called'],
      sequences_capture_started_at: '2026-12-05T00:00:00.000Z',
      sequences_captured_at: '2026-12-05T00:00:01.000Z',
      sequences: sequenceOverride,
      excluded: { oauth_tokens: 'excluded', user_sessions: 'excluded', schema_migrations: 'excluded' }
    })],
    ['schema-columns.json', '[]'],
    ['schema-snapshot.json', JSON.stringify({
      schema: 'public',
      tables: [{ table_name: table }],
      columns: [],
      constraints: [],
      indexes: [],
      triggers: [],
      policies: [],
      extensions: [],
      sequences: sequenceOverride
    })],
    ['data/' + table + '.jsonl', row],
    ['row-counts.json', JSON.stringify({
      row_counts: { [table]: rowCount },
      table_checksums: { [table]: { sha256: checksumOverride || hash, bytes: Buffer.byteLength(row) } },
      total_rows: rowCount
    })]
  ];
}


test('native incremental CRC-32 matches the ZIP standard known vector', () => {
  let checksum = updateCrc32(0, Buffer.from('1234'));
  checksum = updateCrc32(checksum, Buffer.from('56789'));
  assert.equal(checksum, 0xcbf43926);
});

test('keyless tenant tables validate their declared composite or user primary keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-keyless-test-'));
  try {
    const fixtures = [
      ['editorial_blog_profiles', { user_id: 7, blog_id: 12, confirmed_profile: 'finance' }],
      ['editorial_mcp_user_settings', { user_id: 7, external_connections_enabled: false }],
      ['editorial_selected_blogs', { user_id: 7, blog_id: 12 }],
      ['indexing_recovery_settings', { user_id: 7, blog_id: 12, automatic_recovery_enabled: false }],
      ['guided_layout_capture_runs', { id: '7b3c2a10-4d5e-4f60-8a70-123456789abc', source_capture_run_id: '8c4d3b21-5e6f-4a70-9b80-23456789abcd', user_id: 7, blog_id: 12 }],
      ['guided_layout_capture_run_progress', { user_id: 7, blog_id: 12, capture_run_id: '7b3c2a10-4d5e-4f60-8a70-123456789abc', mission_id: 'header' }]
    ];
    for (const [table, rowValue] of fixtures) {
      const path = await makeArchive(directory, fixtureEntries({ table, rowValue }));
      assert.deepEqual(await validateExportArchive(path), { tables: 1, totalRows: 1, sequences: 0 });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('capture run export rejects an invalid optional source inspection UUID', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-run-uuid-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries({
      table: 'guided_layout_capture_runs',
      rowValue: { id: '7b3c2a10-4d5e-4f60-8a70-123456789abc', source_capture_run_id: 'not-a-uuid' }
    }));
    await assert.rejects(validateExportArchive(path), /export_jsonl_invalid_source_capture_run_id/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('completed ZIP passes central-directory, table-count, byte-count and SHA-256 validation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries());
    assert.deepEqual(await validateExportArchive(path), { tables: 1, totalRows: 1, sequences: 0 });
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
  assert.ok(source.includes("dataExportRouter.get('/legacy-download', authorizeExport, startLegacyExport)"));
  assert.ok(source.includes("dataExportRouter.get('/legacy-download/status/:jobId', authorizeExport"));
  assert.ok(source.includes("dataExportRouter.get('/legacy-download/file/:jobId', authorizeExport"));
  assert.ok(source.includes('preserveArchive: true'));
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
  assert.ok(source.includes('sequences,'));
  assert.ok(source.includes('sequence_state_fields: [\'last_value\', \'is_called\']'));
  assert.ok(source.includes('SELECT last_value::text AS last_value, is_called'));
  assert.ok(source.includes('schema-snapshot.json'));
  assert.ok(source.includes('pg_get_constraintdef'));
  assert.ok(source.includes('FROM pg_indexes'));
  assert.ok(source.includes('JOIN pg_sequences'));
  assert.ok(source.includes('pg_depend'));
});


test('ZIP with malformed JSONL is rejected even when its checksum matches', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const malformed = '{invalid json}' + String.fromCharCode(10);
    const path = await makeArchive(directory, fixtureEntries({ rawRow: malformed }));
    await assert.rejects(validateExportArchive(path), /export_jsonl_invalid_json/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('ZIP with duplicate primary keys is rejected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const row = JSON.stringify({ id: 1, title: 'same' }) + String.fromCharCode(10) +
      JSON.stringify({ id: 1, title: 'duplicate' }) + String.fromCharCode(10);
    const hash = createHash('sha256').update(row).digest('hex');
    const entries = fixtureEntries();
    const updated = entries.map(([name, value]) => {
      if (name === 'data/blogs.jsonl') return [name, row];
      if (name === 'row-counts.json') return [name, JSON.stringify({
        row_counts: { blogs: 2 },
        table_checksums: { blogs: { sha256: hash, bytes: Buffer.byteLength(row) } },
        total_rows: 2
      })];
      return [name, value];
    });
    const path = await makeArchive(directory, updated);
    await assert.rejects(validateExportArchive(path), /export_jsonl_duplicate_primary_key/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('manifest sequence metadata requires is_called', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const sequence = {
      table_schema: 'public', table_name: 'blogs', column_name: 'id',
      sequence_schema: 'public', sequence_name: 'blogs_id_seq',
      last_value: '405', captured_at: '2026-12-05T00:00:00.000Z'
    };
    const entries = fixtureEntries({ sequenceOverride: [sequence] }).map(([name, value]) =>
      name === 'schema-snapshot.json'
        ? [name, JSON.stringify({ schema: 'public', tables: [{ table_name: 'blogs' }], columns: [], constraints: [], indexes: [], triggers: [], policies: [], extensions: [], sequences: [sequence] })]
        : [name, value]
    );
    const path = await makeArchive(directory, entries);
    await assert.rejects(validateExportArchive(path), /export_sequence_state_incomplete/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('ZIP accepts and preserves complete sequence state including is_called=false', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const sequence = {
      table_schema: 'public', table_name: 'blogs', column_name: 'id',
      sequence_schema: 'public', sequence_name: 'blogs_id_seq',
      data_type: 'bigint', start_value: '1', min_value: '1', max_value: '9223372036854775807',
      increment_by: '1', cycle: false, cache_size: '1',
      last_value: '1', is_called: false, captured_at: '2026-12-05T00:00:00.000Z'
    };
    const path = await makeArchive(directory, fixtureEntries({ sequenceOverride: [sequence] }));
    assert.deepEqual(await validateExportArchive(path), { tables: 1, totalRows: 1, sequences: 1 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('ZIP entry CRC-32 is verified independently of JSONL SHA-256', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries(), { store: true });
    const bytes = readFileSync(path);
    const targetName = Buffer.from('data/blogs.jsonl');
    let dataOffset = -1;
    for (let offset = 0; offset <= bytes.length - 30; offset += 1) {
      if (bytes.readUInt32LE(offset) !== 0x04034b50) continue;
      const nameLength = bytes.readUInt16LE(offset + 26);
      const extraLength = bytes.readUInt16LE(offset + 28);
      const name = bytes.subarray(offset + 30, offset + 30 + nameLength);
      if (!name.equals(targetName)) continue;
      dataOffset = offset + 30 + nameLength + extraLength;
      break;
    }
    assert.ok(dataOffset >= 0, 'stored JSONL local-file header must be found');
    bytes[dataOffset + 17] ^= 0x01;
    await writeFile(path, bytes);
    await assert.rejects(validateExportArchive(path), error => error.message === 'export_zip_crc_mismatch:data/blogs.jsonl');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('archive validator reports entry progress and completion without changing validation results', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'export-test-'));
  try {
    const path = await makeArchive(directory, fixtureEntries());
    const events = [];
    const result = await validateExportArchive(path, { onProgress: event => events.push(event) });
    assert.deepEqual(result, { tables: 1, totalRows: 1, sequences: 0 });
    assert.ok(events.some(event => event.event === 'entry_started' && event.entry === 'manifest.json'));
    assert.ok(events.some(event => event.event === 'entry_completed' && event.entry === 'data/blogs.jsonl'));
    assert.equal(events.at(-1).event, 'completed');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('legacy export uses an authenticated background job and preserves the validated archive for retryable download', () => {
  assert.ok(source.includes('let activeLegacyExportJob = null'));
  assert.ok(source.includes('LEGACY_EXPORT_JOB_TTL_MS'));
  assert.ok(source.includes('archive_ready'));
  assert.ok(source.includes('lock_preserved_until_download_or_expiry'));
  assert.ok(source.includes('cleanupLegacyExportJob(job)'));
  assert.ok(source.includes('download_interrupted'));
  assert.ok(source.includes('job.downloadInProgress'));
  assert.ok(source.includes('window.location.assign(downloadUrl)'));
  assert.ok(source.includes("credentials:'same-origin'"));
});


test('primary database backup is generated as a validated background job with retryable download', () => {
  assert.ok(source.includes("dataExportRouter.get('/download', authorizeExport, startDatabaseExport)"));
  assert.ok(source.includes("dataExportRouter.get('/download/status/:jobId', authorizeExport"));
  assert.ok(source.includes("dataExportRouter.get('/download/file/:jobId', authorizeExport"));
  assert.ok(source.includes('renderDatabaseExportProgressPage'));
  assert.ok(source.includes('preserveArchive: true'));
  assert.ok(source.includes('activeDatabaseExportJob'));
  assert.ok(source.includes('cleanupDatabaseExportJob'));
});
