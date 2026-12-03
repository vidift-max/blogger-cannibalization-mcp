import path from 'node:path';
import { promises as fs } from 'node:fs';
import yauzl from 'yauzl';
import pg from 'pg';
import { decryptSecret } from '../src/security.js';
import {
  validateBackupEntries,
  assertRowsMatchSchema,
  orderTablesByForeignKeys,
  quoteSqlIdentifier,
  assertIsolatedRestoreTarget,
  runRestoreTransaction
} from '../src/backup-restore.js';

const { Pool } = pg;
let restorePool;

const MAX_ENTRIES = 5000;
const MAX_ENTRY_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 750 * 1024 * 1024;

function readZip(zipPath) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError) return reject(openError);
      const files = new Map();
      let totalBytes = 0;
      let entryCount = 0;
      let settled = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        try { zip.close(); } catch {}
        reject(error);
      };
      zip.on('error', fail);
      zip.on('end', () => {
        if (settled) return;
        settled = true;
        resolve(files);
      });
      zip.on('entry', entry => {
        if (settled) return;
        entryCount++;
        const name = String(entry.fileName || '');
        const normalized = path.posix.normalize(name);
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (
          entryCount > MAX_ENTRIES ||
          !name ||
          name.includes('\\') ||
          name.startsWith('/') ||
          /^[a-zA-Z]:/.test(name) ||
          normalized === '..' ||
          normalized.startsWith('../') ||
          mode === 0o120000
        ) return fail(new Error('O ZIP contém caminho inválido, link simbólico ou arquivos demais.'));
        if (name.endsWith('/')) {
          zip.readEntry();
          return;
        }
        if (files.has(name)) return fail(new Error('O ZIP contém nomes de arquivo duplicados.'));
        if (!Number.isFinite(entry.uncompressedSize) || entry.uncompressedSize > MAX_ENTRY_BYTES) {
          return fail(new Error('Um arquivo do ZIP ultrapassa o limite de 100 MB.'));
        }
        totalBytes += entry.uncompressedSize;
        if (totalBytes > MAX_TOTAL_BYTES) return fail(new Error('O conteúdo descompactado ultrapassa 750 MB.'));
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return fail(streamError);
          const chunks = [];
          let received = 0;
          stream.on('data', chunk => {
            received += chunk.length;
            if (received > MAX_ENTRY_BYTES) {
              stream.destroy();
              return fail(new Error('Um arquivo do ZIP ultrapassou o limite permitido.'));
            }
            chunks.push(chunk);
          });
          stream.on('error', fail);
          stream.on('end', () => {
            if (settled) return;
            if (received !== entry.uncompressedSize) return fail(new Error('Tamanho interno inconsistente no ZIP.'));
            files.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

function stable(value) {
  return JSON.stringify(value);
}

function compareSchema(expected, actual, fields, label) {
  const project = rows => rows.map(row => Object.fromEntries(fields.map(field => [field, row[field] ?? null])))
    .sort((a, b) => stable(a).localeCompare(stable(b)));
  if (stable(project(expected)) !== stable(project(actual))) {
    throw new Error('O schema de destino não corresponde ao backup (' + label + '). Use a mesma versão das migrações; nenhum dado foi gravado.');
  }
}

async function inspectTarget(client, backup) {
  const database = (await client.query('SELECT current_database() AS name')).rows[0].name;
  assertIsolatedRestoreTarget({
    targetUrl: process.env.RESTORE_DATABASE_URL,
    productionUrl: process.env.DATABASE_URL,
    databaseName: database,
    confirmedDatabase: process.env.RESTORE_CONFIRM_DATABASE,
    confirmEmpty: process.env.RESTORE_CONFIRM_EMPTY_DATABASE
  });

  const existingObjects = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')`
  );
  if (Number(existingObjects.rows[0].count) !== 0) {
    throw new Error('O schema public do destino já contém objetos. Use um banco descartável recém-criado; nenhuma migração foi executada.');
  }

  const migrationSql = await fs.readFile(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');
  await client.query(migrationSql);

  const tables = (await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`
  )).rows.map(row => row.table_name);
  const expectedTables = [...backup.tableNames].sort();
  if (stable(tables) !== stable(expectedTables)) {
    throw new Error('As tabelas do banco de destino não correspondem ao inventário do backup.');
  }

  const actualColumns = (await client.query(
    `SELECT table_name, ordinal_position, column_name, data_type, udt_name, is_nullable, column_default
     FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position`
  )).rows;
  compareSchema(backup.schema.columns, actualColumns,
    ['table_name','ordinal_position','column_name','data_type','udt_name','is_nullable','column_default'],
    'colunas');

  const actualConstraints = (await client.query(
    `SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type,
            pg_get_constraintdef(c.oid, true) AS definition
     FROM information_schema.table_constraints tc
     JOIN pg_constraint c ON c.conname=tc.constraint_name
     JOIN pg_class t ON t.oid=c.conrelid
     JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=tc.table_schema
     WHERE tc.table_schema='public' ORDER BY tc.table_name, tc.constraint_name`
  )).rows;
  compareSchema(backup.schema.constraints, actualConstraints,
    ['table_schema','table_name','constraint_name','constraint_type','definition'],
    'restrições');

  const counts = {};
  for (const table of tables) {
    const name = quoteSqlIdentifier(table);
    const result = await client.query('SELECT COUNT(*)::bigint AS count FROM public.' + name);
    counts[table] = Number(result.rows[0].count);
  }
  if (Object.values(counts).some(count => count !== 0)) {
    throw new Error('O banco de destino não está vazio. Restauração cancelada sem modificar dados.');
  }
  return { database, tables };
}

async function restoreRows(client, backup) {
  const { manifest, schema, tableRows, tableNames } = backup;
  const order = orderTablesByForeignKeys(tableNames, schema.constraints);
  const expectedColumns = new Map();
  for (const column of schema.columns) {
    if (!expectedColumns.has(column.table_name)) expectedColumns.set(column.table_name, []);
    expectedColumns.get(column.table_name).push(column.column_name);
  }
  const skippedTables = ['user_sessions'];
  const inserted = {};

  for (const table of order) {
    if (skippedTables.includes(table)) {
      inserted[table] = 0;
      continue;
    }
    const rows = tableRows.get(table) || [];
    const columns = expectedColumns.get(table) || [];
    if (!columns.length && rows.length) throw new Error('Colunas não encontradas para ' + table);
    const columnSql = columns.map(quoteSqlIdentifier).join(', ');
    const placeholders = columns.map((_, index) => '$' + (index + 1)).join(', ');
    const statement = 'INSERT INTO public.' + quoteSqlIdentifier(table) +
      ' (' + columnSql + ') VALUES (' + placeholders + ')';

    for (const row of rows) {
      if (table === 'oauth_tokens') {
        decryptSecret(row.encrypted_access_token);
        decryptSecret(row.encrypted_refresh_token);
      }
      await client.query(statement, columns.map(column => row[column]));
    }
    inserted[table] = rows.length;
  }

  for (const column of schema.columns.filter(item => /nextval\(/i.test(String(item.column_default || '')))) {
    const table = String(column.table_name);
    const col = String(column.column_name);
    const relation = 'public.' + quoteSqlIdentifier(table);
    const max = await client.query(
      'SELECT COALESCE(MAX(' + quoteSqlIdentifier(col) + '),0)::bigint AS value, COUNT(*)::bigint AS count FROM ' + relation
    );
    const sequence = await client.query(
      'SELECT pg_get_serial_sequence($1,$2) AS name',
      ['public.' + table, col]
    );
    if (sequence.rows[0].name) {
      // ALTER SEQUENCE RESTART is transactional; setval() is not rolled back.
      const hasRows = BigInt(max.rows[0].count) > 0n;
      const nextValue = hasRows ? (BigInt(max.rows[0].value) + 1n).toString() : '1';
      await client.query('ALTER SEQUENCE ' + sequence.rows[0].name + ' RESTART WITH ' + nextValue);
    }
  }

  const tableVerification = [];
  for (const table of tableNames) {
    const actual = await client.query('SELECT COUNT(*)::bigint AS count FROM public.' + quoteSqlIdentifier(table));
    const expected = table === 'user_sessions' ? 0 : manifest.tables.find(item => item.name === table).rows;
    const actualRows = Number(actual.rows[0].count);
    const passed = actualRows === expected;
    tableVerification.push({ table, expectedRows: expected, actualRows, passed, skipped: skippedTables.includes(table) });
    if (!passed) {
      throw new Error('Contagem após restauração divergente na tabela ' + table);
    }
  }
  return { inserted, skippedTables, tableVerification };
}

async function main() {
  const zipPath = process.argv[2];
  if (!zipPath) throw new Error('Uso: node scripts/restore-admin-backup.js <arquivo.zip>');
  const files = await readZip(path.resolve(zipPath));
  const backup = validateBackupEntries(files);
  assertRowsMatchSchema(backup.tableRows, backup.schema.columns);

  if (!process.env.RESTORE_DATABASE_URL || !process.env.DATABASE_URL) {
    throw new Error('Defina DATABASE_URL e RESTORE_DATABASE_URL separadamente. A restauração não usa a conexão padrão.');
  }
  restorePool = new Pool({
    connectionString: process.env.RESTORE_DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
    max: 1,
    connectionTimeoutMillis: 10000,
    application_name: 'blogger-admin-backup-restore'
  });
  const client = await restorePool.connect();
  try {
    const execute = process.env.RESTORE_EXECUTE === 'YES';
    const outcome = await runRestoreTransaction(client, async () => {
      // A migração e a inspeção também ficam dentro da transação:
      // no dry-run, até a criação do schema é revertida.
      const target = await inspectTarget(client, backup);
      const oauthRows = backup.tableRows.get('oauth_tokens') || [];
      for (const row of oauthRows) {
        decryptSecret(row.encrypted_access_token);
        decryptSecret(row.encrypted_refresh_token);
      }
      const summary = {
        archive: path.basename(zipPath),
        database: target.database,
        tables: backup.tableNames.length,
        exportedRows: backup.manifest.tables.reduce((sum, table) => sum + table.rows, 0),
        bloggerArticles: backup.manifest.blogger?.articles ?? null,
        bloggerPages: backup.manifest.blogger?.pages ?? null,
        skippedSessions: (backup.tableRows.get('user_sessions') || []).length,
        sessionsRestored: false,
        bloggerArticlesArchived: backup.manifest.blogger?.articles ?? null,
        bloggerPagesArchived: backup.manifest.blogger?.pages ?? null,
        bloggerContentRestored: false,
        recoveryScope: 'PostgreSQL public schema only; Blogger articles/pages remain available only as JSON files in the archive',
        execution: execute ? 'restore' : 'dry-run'
      };
      if (!execute) return { summary, result: null };
      const result = await restoreRows(client, backup);
      return { summary, result };
    }, { commit: execute });

    if (!execute) {
      console.log(JSON.stringify({
        ok: true,
        validated: true,
        ...outcome.summary,
        transaction: 'rolled_back',
        message: 'Dry-run concluído. Migração, schema e quaisquer alterações foram revertidos; nenhuma alteração permaneceu no banco isolado.'
      }, null, 2));
      return;
    }
    console.log(JSON.stringify({
      ok: true,
      restored: true,
      ...outcome.summary,
      ...outcome.result,
      transaction: 'committed',
      recoveryReport: {
        generatedAt: new Date().toISOString(),
        status: 'passed',
        archive: path.basename(zipPath),
        database: outcome.summary.database,
        sourceChecksums: 'verified',
        schemaAndConstraints: 'matched',
        tables: outcome.result.tableVerification,
        skippedTables: outcome.result.skippedTables,
        blogger: {
          articlesInArchive: outcome.summary.bloggerArticlesArchived,
          pagesInArchive: outcome.summary.bloggerPagesArchived,
          contentRestored: false
        },
        sessionsRestored: false,
        notes: [
          'Contagens pós-restauração verificadas para todas as tabelas.',
          'O conteúdo Blogger permanece somente no arquivo ZIP.',
          'Sessões não foram restauradas.'
        ]
      }
    }, null, 2));
  } finally {
    client.release();
  }
}

try {
  await main();
} catch (error) {
  console.error('RESTORE_ABORTED:', error.message);
  process.exitCode = 1;
} finally {
  if (restorePool) await restorePool.end();
}
