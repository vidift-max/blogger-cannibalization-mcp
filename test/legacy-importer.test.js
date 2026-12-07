import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLegacyImportTarget } from '../src/legacy-importer.js';

test('requires explicit isolated-target opt-in and exact database confirmation', () => {
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: false, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: 'localhost'
  }), /restore_explicit_isolated_target_confirmation_required/);
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'another_database', host: 'localhost'
  }), /restore_explicit_isolated_target_confirmation_required/);
});

test('blocks Neon and Render managed hosts even with explicit confirmation', () => {
  for (const host of ['ep-example.neon.tech', 'dpg-example.render.com']) {
    assert.throws(() => assertLegacyImportTarget({
      allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
      actualDatabaseName: 'restore_test', host
    }), /restore_managed_production_host_blocked/);
  }
});

test('accepts an explicitly confirmed isolated local PostgreSQL database', () => {
  assert.doesNotThrow(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: '127.0.0.1'
  }));
});

test('fails closed when the database host cannot be verified', () => {
  assert.throws(() => assertLegacyImportTarget({
    allowIsolatedTarget: true, expectedDatabaseName: 'restore_test',
    actualDatabaseName: 'restore_test', host: ''
  }), /restore_target_host_unverified/);
});

import { ZipArchive } from 'archiver';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restoreLegacyArchive } from '../src/legacy-importer.js';

async function createValidArchiveFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'legacy-importer-test-'));
  const archivePath = join(directory, 'fixture.zip');
  const tableNames = [
    'app_users', 'blogs', 'posts', 'post_backups',
    'analysis_runs', 'audit_events', 'correction_batches', 'correction_batch_items'
  ];
  const schemaColumns = tableNames.map(table_name => ({
    table_name, column_name: 'id', ordinal_position: 1,
    data_type: 'bigint', udt_schema: 'pg_catalog', udt_name: 'int8'
  }));
  const capturedAt = new Date().toISOString();
  const sequences = tableNames.map(table_name => ({
    table_schema: 'public', table_name, column_name: 'id',
    sequence_schema: 'public', sequence_name: table_name + '_id_seq',
    data_type: 'bigint', start_value: '1', min_value: '1',
    max_value: '9223372036854775807', increment_by: '1',
    cycle: false, cache_size: 1, last_value: '1', is_called: false,
    captured_at: capturedAt
  }));
  const rowCounts = {};
  const tableChecksums = {};
  const dataEntries = [];
  for (const table of tableNames) {
    const data = Buffer.from(JSON.stringify({ id: 1 }) + '\n');
    rowCounts[table] = 1;
    tableChecksums[table] = {
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex')
    };
    dataEntries.push([ 'data/' + table + '.jsonl', data ]);
  }
  const manifest = {
    format: 'blogger-database-export', version: 1, created_at: capturedAt,
    source: {
      database_name: 'legacy_fixture', postgres_version: '18',
      transaction_isolation: 'repeatable read',
      transaction_read_only: true, snapshot_consistency: true
    },
    sequence_state_is_transactional: false,
    sequence_state_fields: ['last_value', 'is_called'],
    sequences_capture_started_at: capturedAt,
    sequences_captured_at: capturedAt,
    sequences, tables: tableNames
  };
  const schemaSnapshot = {
    schema: 'public',
    tables: tableNames.map(table_name => ({ table_name })),
    columns: schemaColumns, constraints: [], indexes: [],
    triggers: [], policies: [], extensions: [], sequences
  };
  const metadataEntries = [
    ['manifest.json', Buffer.from(JSON.stringify(manifest))],
    ['schema-columns.json', Buffer.from(JSON.stringify(schemaColumns))],
    ['schema-snapshot.json', Buffer.from(JSON.stringify(schemaSnapshot))],
    ['row-counts.json', Buffer.from(JSON.stringify({
      row_counts: rowCounts, table_checksums: tableChecksums, total_rows: 8
    }))]
  ];
  const output = createWriteStream(archivePath);
  const zip = new ZipArchive({ zlib: { level: 6 } });
  const closed = new Promise((resolve, reject) => {
    output.once('close', resolve);
    output.once('error', reject);
    zip.once('error', reject);
  });
  zip.pipe(output);
  for (const [name, data] of [...metadataEntries, ...dataEntries]) zip.append(data, { name });
  await zip.finalize();
  await closed;
  return { directory, archivePath };
}

test('validates and reads a real ZIP archive before checking the isolated target gate', async () => {
  const fixture = await createValidArchiveFixture();
  const calls = [];
  const client = {
    connectionParameters: { host: '127.0.0.1' },
    async query(sql) {
      calls.push(sql);
      return { rows: [{ database_name: 'restore_test' }] };
    }
  };
  try {
    await assert.rejects(
      restoreLegacyArchive({
        archivePath: fixture.archivePath,
        client,
        allowIsolatedTarget: false,
        expectedDatabaseName: 'restore_test'
      }),
      /restore_explicit_isolated_target_confirmation_required/
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0], /current_database/);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});
