import { createInterface } from 'node:readline';
import yauzl from 'yauzl';
import { validateExportArchive } from './export-archive-validator.js';
import {
  LEGACY_RESTORE_TABLE_ORDER, buildLegacyImportPlan, buildLegacyInsertStatement,
  normalizeLegacyImportValue, planLegacySequenceRestore
} from './legacy-import-plan.js';

const TARGET_TABLES = [...LEGACY_RESTORE_TABLE_ORDER, 'oauth_tokens', 'user_sessions', 'pages', 'sync_runs'];
const REQUIRED_MIGRATIONS = ['001_initial.sql', '002_editorial_sync.sql'];
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function quoteIdentifier(value) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new Error('restore_target_identifier_invalid');
  return '"' + value + '"';
}

export function assertLegacyImportTarget({ allowIsolatedTarget, expectedDatabaseName, actualDatabaseName, host }) {
  if (allowIsolatedTarget !== true || typeof expectedDatabaseName !== 'string' ||
      !expectedDatabaseName.trim() || actualDatabaseName !== expectedDatabaseName) {
    throw new Error('restore_explicit_isolated_target_confirmation_required');
  }
  if (typeof host !== 'string' || !host.trim()) throw new Error('restore_target_host_unverified');
  const normalizedHost = host.toLowerCase();
  if (normalizedHost.includes('neon.tech') || normalizedHost.includes('render.com')) {
    throw new Error('restore_managed_production_host_blocked');
  }
}

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: false, validateEntrySizes: true },
      (error, zipFile) => error ? reject(error) : resolve(zipFile));
  });
}

async function listZipEntries(zipFile) {
  const entries = new Map();
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      zipFile.off('error', onError);
      zipFile.off('entry', onEntry);
      zipFile.off('end', onEnd);
    };
    const onError = error => { cleanup(); reject(error); };
    const onEntry = entry => {
      if (entries.has(entry.fileName)) {
        cleanup();
        reject(new Error('restore_duplicate_zip_entry'));
        return;
      }
      entries.set(entry.fileName, entry);
      zipFile.readEntry();
    };
    const onEnd = () => { cleanup(); resolve(); };
    zipFile.on('error', onError);
    zipFile.on('entry', onEntry);
    zipFile.on('end', onEnd);
    zipFile.readEntry();
  });
  return entries;
}

function openEntryStream(zipFile, entry) {
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream));
  });
}

async function readMetadata(zipFile, entry) {
  const stream = await openEntryStream(zipFile, entry);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) {
      stream.destroy();
      throw new Error('restore_metadata_too_large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function* readJsonlRows(zipFile, entry) {
  const stream = await openEntryStream(zipFile, entry);
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) throw new Error('restore_jsonl_blank_line');
    let row;
    try { row = JSON.parse(line); } catch { throw new Error('restore_jsonl_invalid_json'); }
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('restore_jsonl_row_invalid');
    yield row;
  }
}

async function inspectTarget(client) {
  const database = await client.query('SELECT current_database() AS database_name');
  const columns = await client.query(
    "SELECT table_name, column_name FROM information_schema.columns " +
    "WHERE table_schema='public' AND table_name = ANY($1::text[]) ORDER BY table_name, ordinal_position",
    [LEGACY_RESTORE_TABLE_ORDER]
  );
  const sequences = await client.query(
    "SELECT tn.nspname AS table_schema, tc.relname AS table_name, ta.attname AS column_name, " +
    "sn.nspname AS sequence_schema, sc.relname AS sequence_name " +
    "FROM pg_class sc JOIN pg_namespace sn ON sn.oid=sc.relnamespace " +
    "JOIN pg_depend d ON d.objid=sc.oid AND d.classid='pg_class'::regclass " +
    "AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i') " +
    "JOIN pg_class tc ON tc.oid=d.refobjid JOIN pg_namespace tn ON tn.oid=tc.relnamespace " +
    "JOIN pg_attribute ta ON ta.attrelid=tc.oid AND ta.attnum=d.refobjsubid " +
    "WHERE sc.relkind='S' AND tn.nspname='public' AND tc.relname=ANY($1::text[]) " +
    "ORDER BY tc.relname, ta.attname",
    [LEGACY_RESTORE_TABLE_ORDER]
  );
  return { databaseName: database.rows[0]?.database_name, columns: columns.rows, sequences: sequences.rows };
}

async function assertTargetReady(client) {
  const lockList = TARGET_TABLES.map(name => '"public".' + quoteIdentifier(name)).join(', ');
  await client.query('LOCK TABLE ' + lockList + ' IN SHARE ROW EXCLUSIVE MODE');
  const migrations = await client.query(
    'SELECT filename FROM public.schema_migrations WHERE filename = ANY($1::text[])',
    [REQUIRED_MIGRATIONS]
  );
  const applied = new Set(migrations.rows.map(row => row.filename));
  if (REQUIRED_MIGRATIONS.some(name => !applied.has(name))) throw new Error('restore_target_migrations_incomplete');

  for (const table of TARGET_TABLES) {
    const result = await client.query('SELECT count(*)::text AS count FROM "public".' + quoteIdentifier(table));
    if (result.rows[0]?.count !== '0') throw new Error('restore_target_not_empty:' + table);
  }
}

export async function restoreLegacyArchive({ archivePath, client, allowIsolatedTarget = false, expectedDatabaseName }) {
  if (!archivePath || !client || typeof client.query !== 'function') throw new Error('restore_arguments_invalid');
  const validation = await validateExportArchive(archivePath);
  const zipFile = await openZip(archivePath);
  let transactionStarted = false;

  try {
    const entries = await listZipEntries(zipFile);
    for (const name of ['manifest.json', 'row-counts.json', 'schema-columns.json']) {
      if (!entries.has(name)) throw new Error('restore_archive_metadata_missing');
    }
    const manifest = await readMetadata(zipFile, entries.get('manifest.json'));
    const rowCounts = await readMetadata(zipFile, entries.get('row-counts.json'));
    const schemaColumns = await readMetadata(zipFile, entries.get('schema-columns.json'));

    const dbResult = await client.query('SELECT current_database() AS database_name');
    const actualDatabaseName = dbResult.rows[0]?.database_name;
    assertLegacyImportTarget({
      allowIsolatedTarget, expectedDatabaseName, actualDatabaseName,
      host: client.connectionParameters?.host
    });

    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    transactionStarted = true;
    const target = await inspectTarget(client);
    await assertTargetReady(client);
    if (target.databaseName !== actualDatabaseName) throw new Error('restore_target_database_changed');

    const plan = buildLegacyImportPlan({
      manifest, rowCounts, schemaColumns,
      targetColumns: target.columns, targetSequences: target.sequences
    });

    let importedRows = 0;
    for (const tablePlan of plan.tables) {
      const entry = entries.get('data/' + tablePlan.table + '.jsonl');
      if (!entry) throw new Error('restore_table_entry_missing:' + tablePlan.table);
      const columns = tablePlan.columns.map(column => column.name);
      const insertSql = buildLegacyInsertStatement(tablePlan.table, columns);
      let tableRows = 0;
      for await (const row of readJsonlRows(zipFile, entry)) {
        const keys = Object.keys(row);
        if (keys.length !== columns.length || columns.some(name => !Object.hasOwn(row, name))) {
          throw new Error('restore_row_columns_mismatch:' + tablePlan.table);
        }
        const values = tablePlan.columns.map(column => normalizeLegacyImportValue(row[column.name], column));
        await client.query(insertSql, values);
        tableRows += 1;
        importedRows += 1;
      }
      if (tableRows !== tablePlan.expectedRows) throw new Error('restore_imported_row_count_mismatch:' + tablePlan.table);
    }

    for (const sequence of plan.sequences) {
      const maxResult = await client.query(
        'SELECT max(' + quoteIdentifier(sequence.column) + ')::text AS max_id FROM "public".' + quoteIdentifier(sequence.table)
      );
      const state = planLegacySequenceRestore(sequence, maxResult.rows[0]?.max_id ?? null);
      const qualifiedSequence = '"' + sequence.sequenceSchema + '"."' + sequence.sequenceName + '"';
      await client.query('SELECT setval($1::regclass, $2::bigint, $3::boolean)',
        [qualifiedSequence, state.lastValue, state.isCalled]);
    }

    for (const tablePlan of plan.tables) {
      const result = await client.query(
        'SELECT count(*)::text AS count FROM "public".' + quoteIdentifier(tablePlan.table)
      );
      if (result.rows[0]?.count !== String(tablePlan.expectedRows)) {
        throw new Error('restore_post_import_count_mismatch:' + tablePlan.table);
      }
    }

    await client.query('COMMIT');
    transactionStarted = false;
    return {
      ok: true, validation, importedRows, tables: plan.tables.length,
      sequences: plan.sequences.length, targetDatabase: actualDatabaseName
    };
  } catch (error) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    throw error;
  } finally {
    try { zipFile.close(); } catch {}
  }
}
