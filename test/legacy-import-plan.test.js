import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLegacyImportPlan,
  buildLegacyInsertStatement,
  normalizeLegacyImportValue,
  planLegacySequenceRestore
} from '../src/legacy-import-plan.js';

const tableNames = [
  'app_users', 'blogs', 'posts', 'post_backups',
  'analysis_runs', 'audit_events', 'correction_batches', 'correction_batch_items'
];

function fixture() {
  const schemaColumns = tableNames.flatMap(table => [
    { table_name: table, column_name: 'id', ordinal_position: 1, data_type: 'bigint', udt_name: 'int8' },
    { table_name: table, column_name: 'payload', ordinal_position: 2, data_type: 'jsonb', udt_name: 'jsonb' }
  ]);
  const targetColumns = schemaColumns.map(({ table_name, column_name }) => ({ table_name, column_name }));
  const sequences = tableNames.map(table => ({
    table_schema: 'public', table_name: table, column_name: 'id',
    sequence_schema: 'public', sequence_name: `${table}_id_seq`,
    last_value: '100', is_called: true, increment_by: '1'
  }));
  const targetSequences = sequences.map(({ table_name, column_name, sequence_schema, sequence_name }) => ({
    table_name, column_name, sequence_schema, sequence_name
  }));
  return {
    manifest: { format: 'blogger-database-export', version: 1, tables: tableNames, sequences },
    rowCounts: { row_counts: Object.fromEntries(tableNames.map(table => [table, 1])) },
    schemaColumns,
    targetColumns,
    targetSequences
  };
}

test('builds deterministic dependency-ordered plan for all eight legacy tables', () => {
  const plan = buildLegacyImportPlan(fixture());
  assert.deepEqual(plan.tables.map(table => table.table), tableNames);
  assert.equal(plan.totalRows, 8);
  assert.equal(plan.sequences.length, 8);
});

test('rejects a missing or unexpected legacy table before any database write', () => {
  const input = fixture();
  input.manifest.tables = input.manifest.tables.filter(table => table !== 'blogs');
  assert.throws(() => buildLegacyImportPlan(input), /restore_legacy_table_set_mismatch/);
});

test('rejects source columns that do not exist in the migrated target', () => {
  const input = fixture();
  input.targetColumns = input.targetColumns.filter(column =>
    !(column.table_name === 'posts' && column.column_name === 'payload')
  );
  assert.throws(() => buildLegacyImportPlan(input), /restore_target_column_missing:posts.payload/);
});

test('rejects an invalid table identifier in source metadata', () => {
  const input = fixture();
  input.schemaColumns[0].table_name = 'posts; DROP TABLE app_users';
  assert.throws(() => buildLegacyImportPlan(input), /restore_invalid_identifier/);
});

test('rejects incomplete or negative row counts', () => {
  const input = fixture();
  input.rowCounts.row_counts.posts = -1;
  assert.throws(() => buildLegacyImportPlan(input), /restore_row_count_invalid:posts/);
});

test('converts JSON and JSONB values to JSON text instead of PostgreSQL array syntax', () => {
  const value = [{ key: 'value' }, null];
  assert.equal(normalizeLegacyImportValue(value, { name: 'result', dataType: 'jsonb', udtName: 'jsonb' }), JSON.stringify(value));
});

test('preserves PostgreSQL array values and rejects malformed arrays', () => {
  const value = ['finance', 'seo'];
  assert.equal(normalizeLegacyImportValue(value, { name: 'labels', dataType: 'ARRAY', udtName: '_text' }), value);
  assert.throws(() => normalizeLegacyImportValue('not-array', { name: 'labels', dataType: 'ARRAY', udtName: '_text' }), /restore_array_value_invalid/);
});

test('creates parameterized INSERT statements with validated identifiers', () => {
  assert.equal(
    buildLegacyInsertStatement('posts', ['id', 'title']),
    'INSERT INTO "public"."posts" ("id", "title") VALUES ($1, $2)'
  );
  assert.throws(() => buildLegacyInsertStatement('posts; DROP TABLE x', ['id']), /restore_invalid_identifier/);
});

test('advances a sequence when imported IDs exceed its separately captured state', () => {
  assert.deepEqual(
    planLegacySequenceRestore({ exportedLastValue: '90', isCalled: true }, '105'),
    { lastValue: '105', isCalled: true }
  );
});

test('marks sequence called when imported maximum equals exported last value', () => {
  assert.deepEqual(
    planLegacySequenceRestore({ exportedLastValue: '105', isCalled: false }, '105'),
    { lastValue: '105', isCalled: true }
  );
});

test('preserves an unused sequence state when the table has no imported rows', () => {
  assert.deepEqual(
    planLegacySequenceRestore({ exportedLastValue: '1', isCalled: false }, null),
    { lastValue: '1', isCalled: false }
  );
});

test('rejects non-positive sequence increments and malformed sequence state', () => {
  const input = fixture();
  input.manifest.sequences[0].increment_by = '0';
  assert.throws(() => buildLegacyImportPlan(input), /restore_sequence_increment_invalid/);
  assert.throws(() => planLegacySequenceRestore({ exportedLastValue: 'not-a-number', isCalled: false }, null), /restore_invalid_integer/);
});

test('requires exactly one source sequence for each legacy table id', () => {
  const missing = fixture();
  missing.manifest.sequences.pop();
  assert.throws(() => buildLegacyImportPlan(missing), /restore_sequence_count_mismatch/);

  const duplicate = fixture();
  duplicate.manifest.sequences[1] = { ...duplicate.manifest.sequences[0] };
  assert.throws(() => buildLegacyImportPlan(duplicate), /restore_duplicate_sequence_mapping/);
});
