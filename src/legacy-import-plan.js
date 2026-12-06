const LEGACY_TABLE_ORDER = Object.freeze([
  'app_users',
  'blogs',
  'posts',
  'post_backups',
  'analysis_runs',
  'audit_events',
  'correction_batches',
  'correction_batch_items'
]);

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(value, label) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw new Error(`restore_invalid_identifier:${label}`);
  }
  return value;
}

function quoteIdentifier(value, label) {
  return '"' + assertIdentifier(value, label) + '"';
}

function assertSafeIntegerString(value, label) {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) {
    throw new Error(`restore_invalid_integer:${label}`);
  }
  return BigInt(value);
}

export const LEGACY_RESTORE_TABLE_ORDER = LEGACY_TABLE_ORDER;

export function buildLegacyImportPlan({
  manifest,
  rowCounts,
  schemaColumns,
  targetColumns,
  targetSequences
}) {
  if (manifest?.format !== 'blogger-database-export' || manifest.version !== 1 ||
      !Array.isArray(manifest.tables)) {
    throw new Error('restore_manifest_invalid');
  }
  if (manifest.tables.length !== LEGACY_TABLE_ORDER.length ||
      LEGACY_TABLE_ORDER.some(table => !manifest.tables.includes(table))) {
    throw new Error('restore_legacy_table_set_mismatch');
  }
  if (!rowCounts || !rowCounts.row_counts ||
      !Array.isArray(schemaColumns) || !Array.isArray(targetColumns) ||
      !Array.isArray(manifest.sequences) || !Array.isArray(targetSequences)) {
    throw new Error('restore_metadata_incomplete');
  }

  const sourceByTable = new Map();
  for (const column of schemaColumns) {
    const table = assertIdentifier(column.table_name, 'source_table');
    const name = assertIdentifier(column.column_name, 'source_column');
    if (!LEGACY_TABLE_ORDER.includes(table) ||
        !Number.isInteger(column.ordinal_position) || column.ordinal_position < 1 ||
        typeof column.udt_name !== 'string' || typeof column.data_type !== 'string') {
      throw new Error('restore_source_column_invalid');
    }
    if (!sourceByTable.has(table)) sourceByTable.set(table, []);
    sourceByTable.get(table).push({ ...column, column_name: name });
  }

  const targetByTable = new Map();
  for (const column of targetColumns) {
    const table = assertIdentifier(column.table_name, 'target_table');
    const name = assertIdentifier(column.column_name, 'target_column');
    if (!targetByTable.has(table)) targetByTable.set(table, new Set());
    targetByTable.get(table).add(name);
  }

  const tables = LEGACY_TABLE_ORDER.map(table => {
    const source = (sourceByTable.get(table) || []).sort((a, b) => a.ordinal_position - b.ordinal_position);
    const target = targetByTable.get(table);
    if (!source.length || !target || !source.some(column => column.column_name === 'id')) {
      throw new Error(`restore_table_schema_missing:${table}`);
    }
    for (const column of source) {
      if (!target.has(column.column_name)) {
        throw new Error(`restore_target_column_missing:${table}.${column.column_name}`);
      }
    }
    const count = rowCounts.row_counts[table];
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`restore_row_count_invalid:${table}`);
    }
    return {
      table,
      columns: source.map(column => ({
        name: column.column_name,
        dataType: column.data_type,
        udtName: column.udt_name
      })),
      expectedRows: count
    };
  });

  if (manifest.sequences.length !== LEGACY_TABLE_ORDER.length) {
    throw new Error('restore_sequence_count_mismatch');
  }
  const sequenceTargets = new Map(targetSequences.map(sequence => [
    `${sequence.table_name}.${sequence.column_name}`, sequence
  ]));
  const seenSequenceColumns = new Set();
  const sequences = manifest.sequences.map(sequence => {
    const table = assertIdentifier(sequence.table_name, 'sequence_table');
    const column = assertIdentifier(sequence.column_name, 'sequence_column');
    assertIdentifier(sequence.sequence_schema, 'sequence_schema');
    const sequenceName = assertIdentifier(sequence.sequence_name, 'sequence_name');
    if (sequence.table_schema !== 'public' || sequence.sequence_schema !== 'public' ||
        !LEGACY_TABLE_ORDER.includes(table) || column !== 'id') {
      throw new Error('restore_sequence_mapping_invalid');
    }
    const sequenceKey = `${table}.${column}`;
    if (seenSequenceColumns.has(sequenceKey)) throw new Error('restore_duplicate_sequence_mapping');
    seenSequenceColumns.add(sequenceKey);
    const target = sequenceTargets.get(sequenceKey);
    if (!target || target.sequence_schema !== 'public' || target.sequence_name !== sequenceName) {
      throw new Error(`restore_target_sequence_mismatch:${table}.${column}`);
    }
    const lastValue = assertSafeIntegerString(sequence.last_value, 'sequence_last_value');
    const increment = assertSafeIntegerString(String(sequence.increment_by), 'sequence_increment');
    if (increment <= 0n) throw new Error('restore_sequence_increment_invalid');
    return {
      table,
      column,
      sequenceSchema: 'public',
      sequenceName,
      exportedLastValue: lastValue.toString(),
      isCalled: sequence.is_called,
      incrementBy: increment.toString()
    };
  });

  return {
    tables,
    sequences,
    totalRows: tables.reduce((sum, table) => sum + table.expectedRows, 0)
  };
}

export function normalizeLegacyImportValue(value, column) {
  if (value === null || value === undefined) return null;
  if (column.dataType === 'json' || column.dataType === 'jsonb' ||
      column.udtName === 'json' || column.udtName === 'jsonb') {
    return JSON.stringify(value);
  }
  if (column.dataType === 'ARRAY' || column.udtName?.startsWith('_')) {
    if (!Array.isArray(value)) throw new Error(`restore_array_value_invalid:${column.name}`);
    return value;
  }
  return value;
}

export function buildLegacyInsertStatement(table, columns) {
  const safeTable = quoteIdentifier(table, 'insert_table');
  if (!Array.isArray(columns) || !columns.length) throw new Error('restore_insert_columns_empty');
  const safeColumns = columns.map(column => quoteIdentifier(column, 'insert_column'));
  const placeholders = columns.map((_column, index) => `$${index + 1}`);
  return `INSERT INTO "public".${safeTable} (${safeColumns.join(', ')}) VALUES (${placeholders.join(', ')})`;
}

export function planLegacySequenceRestore(sequence, maxImportedId) {
  const exported = assertSafeIntegerString(sequence.exportedLastValue, 'sequence_last_value');
  const maxId = maxImportedId === null || maxImportedId === undefined
    ? null
    : assertSafeIntegerString(String(maxImportedId), 'max_imported_id');
  if (maxId !== null && maxId < 0n) throw new Error('restore_max_id_invalid');

  if (maxId !== null && maxId > exported) {
    return { lastValue: maxId.toString(), isCalled: true };
  }
  if (maxId !== null && maxId === exported) {
    return { lastValue: exported.toString(), isCalled: true };
  }
  return { lastValue: exported.toString(), isCalled: Boolean(sequence.isCalled) };
}
