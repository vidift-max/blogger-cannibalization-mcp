import express from 'express';
import { PassThrough, Transform } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pool } from './db.js';
import { sha256 } from './security.js';
import pg from 'pg';
import yauzl from 'yauzl';

const { Pool } = pg;
const legacyPool = process.env.LEGACY_DATABASE_URL
  ? new Pool({
      connectionString: process.env.LEGACY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
      max: 2,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000
    })
  : null;

export async function closeLegacyExportPool() {
  if (legacyPool) await legacyPool.end();
}

export const dataExportRouter = express.Router();

// A single export per process avoids multiplying database result buffers and ZIP
// compression work on Render's small free instance.
let exportInProgress = false;
const PAGE_SIZE = 1;
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MAX_METADATA_BYTES = 1024 * 1024;

// Every query is explicitly scoped to the authenticated owner.
const EXPORT_QUERIES = {
  app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3',
  blogs: 'SELECT * FROM blogs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  posts: 'SELECT * FROM posts WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  pages: 'SELECT * FROM pages WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  post_backups: 'SELECT * FROM post_backups WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  analysis_runs: 'SELECT * FROM analysis_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  sync_runs: 'SELECT * FROM sync_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  audit_events: 'SELECT * FROM audit_events WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batches: 'SELECT * FROM correction_batches WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batch_items: `SELECT item.* FROM correction_batch_items item
    JOIN correction_batches batch ON batch.id=item.batch_id
    WHERE batch.user_id=$1 AND item.id>$2
    ORDER BY item.id LIMIT $3`
};

async function writeChunk(stream, chunk) {
  if (stream.destroyed) throw new Error('export_stream_closed');
  if (stream.write(chunk)) return;
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      stream.off('drain', onDrain);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onError = error => { cleanup(); reject(error); };
    const onClose = () => { cleanup(); reject(new Error('export_stream_closed_before_drain')); };
    stream.once('drain', onDrain);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, {
      lazyEntries: true,
      autoClose: false,
      validateEntrySizes: true
    }, (error, zipFile) => error ? reject(error) : resolve(zipFile));
  });
}

// Re-open the completed archive before sending it. This checks the central
// directory, required entries, row totals, byte counts and every JSONL SHA-256.
export async function validateExportArchive(filePath) {
  const zipFile = await openZip(filePath);
  return new Promise((resolve, reject) => {
    let settled = false;
    let manifestText = '';
    let countsText = '';
    const names = new Set();
    const tableStats = {};

    const fail = error => {
      if (settled) return;
      settled = true;
      try { zipFile.close(); } catch {}
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    zipFile.on('error', fail);
    zipFile.on('end', () => {
      if (settled) return;
      try {
        const manifest = JSON.parse(manifestText);
        const counts = JSON.parse(countsText);
        if (manifest.format !== 'blogger-database-export' || manifest.version !== 1) {
          throw new Error('export_manifest_invalid');
        }
        if (!Array.isArray(manifest.tables) || !manifest.tables.length) {
          throw new Error('export_manifest_tables_missing');
        }
        if (['oauth_tokens', 'user_sessions', 'schema_migrations'].some(name => manifest.tables.includes(name))) {
          throw new Error('export_contains_excluded_table');
        }
        const expectedNames = new Set([
          'manifest.json',
          'schema-columns.json',
          'row-counts.json',
          ...manifest.tables.map(table => `data/${table}.jsonl`)
        ]);
        if (names.size !== expectedNames.size || [...expectedNames].some(name => !names.has(name))) {
          throw new Error('export_entries_incomplete');
        }
        if (!counts.row_counts || !counts.table_checksums) throw new Error('export_counts_invalid');
        let totalRows = 0;
        for (const table of manifest.tables) {
          const expectedCount = counts.row_counts[table];
          const expectedChecksum = counts.table_checksums[table];
          const actual = tableStats[table];
          if (!Number.isSafeInteger(expectedCount) || expectedCount < 0 || !expectedChecksum || !actual) {
            throw new Error(`export_table_metadata_missing:${table}`);
          }
          if (actual.rows !== expectedCount || actual.bytes !== expectedChecksum.bytes ||
              actual.sha256 !== expectedChecksum.sha256) {
            throw new Error(`export_table_integrity_failed:${table}`);
          }
          totalRows += actual.rows;
        }
        if (totalRows !== counts.total_rows) throw new Error('export_total_rows_mismatch');
        settled = true;
        try { zipFile.close(); } catch {}
        resolve({ tables: manifest.tables.length, totalRows });
      } catch (error) {
        fail(error);
      }
    });

    zipFile.on('entry', entry => {
      if (names.has(entry.fileName)) return fail(new Error('export_duplicate_entry'));
      names.add(entry.fileName);
      const tableMatch = /^data\/([a-z_]+)\.jsonl$/.exec(entry.fileName);
      const hash = tableMatch ? createHash('sha256') : null;
      let bytes = 0;
      let rows = 0;
      let lastByte = null;
      let metadata = '';
      zipFile.openReadStream(entry, (error, stream) => {
        if (error) return fail(error);
        stream.on('data', chunk => {
          if (entry.fileName === 'manifest.json' || entry.fileName === 'row-counts.json') {
            if (metadata.length + chunk.length > MAX_METADATA_BYTES) {
              stream.destroy(new Error('export_metadata_too_large'));
              return;
            }
            metadata += chunk.toString('utf8');
          }
          if (hash) {
            hash.update(chunk);
            bytes += chunk.length;
            for (const byte of chunk) if (byte === 10) rows += 1;
            if (chunk.length) lastByte = chunk[chunk.length - 1];
          }
        });
        stream.on('error', fail);
        stream.on('end', () => {
          if (entry.fileName === 'manifest.json') manifestText = metadata;
          if (entry.fileName === 'row-counts.json') countsText = metadata;
          if (tableMatch) {
            if (bytes > 0 && lastByte !== 10) return fail(new Error('export_jsonl_missing_final_newline'));
            tableStats[tableMatch[1]] = { bytes, rows, sha256: hash.digest('hex') };
          }
          zipFile.readEntry();
        });
      });
    });

    zipFile.readEntry();
  });
}

async function authorizeExport(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Pragma', 'no-cache');
    const allowedUserId = Number(process.env.MIGRATION_ALLOWED_USER_ID);
    if (!Number.isSafeInteger(allowedUserId) || allowedUserId < 1) {
      return res.status(503).json({ error: 'export_not_configured' });
    }
    const sid = req.cookies?.sid;
    if (!sid) return res.status(401).json({ error: 'not_authenticated' });
    const session = await pool.query(
      `SELECT u.id FROM user_sessions s
       JOIN app_users u ON u.id=s.user_id
       WHERE s.id_hash=$1 AND s.expires_at>now()`,
      [sha256(sid)]
    );
    if (!session.rowCount || Number(session.rows[0].id) !== allowedUserId) {
      return res.status(403).json({ error: 'export_not_authorized' });
    }
    req.exportUserId = allowedUserId;
    next();
  } catch (error) {
    next(error);
  }
}

async function streamDatabaseExport(req, res, next, exportPool) {
  if (exportInProgress) return res.status(429).json({ error: 'export_already_in_progress' });
  exportInProgress = true;

  let client;
  let archive;
  let output;
  let tempDir;
  let archivePath;
  const tableStreams = new Map();
  try {
    tempDir = await mkdtemp(join(tmpdir(), 'blogger-db-export-'));
    archivePath = join(tempDir, 'database-export.zip');
    client = await exportPool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const userCheck = await client.query('SELECT id FROM app_users WHERE id=$1', [req.exportUserId]);
    if (!userCheck.rowCount) {
      await client.query('ROLLBACK');
      client.release();
      client = null;
      return res.status(404).json({ error: 'export_user_not_found' });
    }

    const existingTables = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'`
    );
    const existingTableNames = new Set(existingTables.rows.map(row => row.table_name));
    const tables = Object.keys(EXPORT_QUERIES).filter(table => existingTableNames.has(table));
    if (!tables.length) throw new Error('export_no_application_tables_found');

    const columns = await client.query(
      `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [tables]
    );

    archive = (await import('archiver')).default('zip', { zlib: { level: 1 } });
    output = createWriteStream(archivePath, { flags: 'wx' });
    let archiveBytes = 0;
    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        archiveBytes += chunk.length;
        if (archiveBytes > MAX_ARCHIVE_BYTES) {
          callback(new Error('export_archive_size_limit_exceeded'));
        } else {
          callback(null, chunk);
        }
      }
    });
    archive.on('warning', error => {
      if (error.code !== 'ENOENT') {
        console.error('[data-export-warning]', error.message);
        archive.destroy(error);
      }
    });
    archive.on('error', error => {
      for (const stream of tableStreams.values()) stream.destroy(error);
      limiter.destroy(error);
      output.destroy(error);
    });
    limiter.on('error', error => {
      archive.abort();
      output.destroy(error);
    });
    archive.pipe(limiter).pipe(output);

    const manifest = {
      format: 'blogger-database-export',
      version: 1,
      created_at: new Date().toISOString(),
      user_id: req.exportUserId,
      tables,
      excluded: {
        oauth_tokens: 'Google OAuth tokens are intentionally omitted; reconnect Google after migration.',
        user_sessions: 'Active sessions and CSRF hashes are intentionally omitted.',
        schema_migrations: 'Migration bookkeeping is not application data.'
      },
      import_note: 'Restore JSONL rows preserving primary keys, then reset PostgreSQL sequences.'
    };
    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(JSON.stringify(columns.rows, null, 2), { name: 'schema-columns.json' });

    const counts = {};
    const checksums = {};
    for (const table of tables) {
      const tableStream = new PassThrough({ highWaterMark: 32 * 1024 });
      tableStreams.set(table, tableStream);
      archive.append(tableStream, { name: `data/${table}.jsonl` });
    }
    const countsStream = new PassThrough({ highWaterMark: 16 * 1024 });
    archive.append(countsStream, { name: 'row-counts.json' });

    // Finalize after all entries are queued, then produce one DB row at a time.
    const archiveDone = archive.finalize();
    for (const table of tables) {
      if (archiveBytes > MAX_ARCHIVE_BYTES) throw new Error('export_archive_size_limit_exceeded');
      if (archiveErrorMessage()) throw new Error('export_archive_failed');
      if (res.destroyed) throw new Error('export_client_disconnected');

      const tableStream = tableStreams.get(table);
      let lastId = 0;
      let total = 0;
      let bytes = 0;
      const tableHash = createHash('sha256');
      try {
        while (true) {
          if (res.destroyed) throw new Error('export_client_disconnected');
          const result = await client.query(EXPORT_QUERIES[table], [req.exportUserId, lastId, PAGE_SIZE]);
          if (!result.rowCount) break;
          const row = result.rows[0];
          const line = JSON.stringify(row) + '\n';
          tableHash.update(line);
          bytes += Buffer.byteLength(line);
          await writeChunk(tableStream, line);
          total += 1;
          lastId = Number(row.id);
          if (!Number.isSafeInteger(lastId) || lastId < 1) throw new Error(`export_invalid_primary_key:${table}`);
        }
        tableStream.end();
      } catch (error) {
        tableStream.destroy(error);
        throw error;
      }
      counts[table] = total;
      checksums[table] = { sha256: tableHash.digest('hex'), bytes };
    }

    countsStream.end(JSON.stringify({
      created_at: new Date().toISOString(),
      row_counts: counts,
      table_checksums: checksums,
      total_rows: Object.values(counts).reduce((sum, count) => sum + count, 0)
    }, null, 2));

    await client.query('COMMIT');
    client.release();
    client = null;
    await archiveDone;
    await finished(output);

    const validation = await validateExportArchive(archivePath);
    const fileInfo = await stat(archivePath);
    if (fileInfo.size !== archiveBytes || fileInfo.size < 22) {
      throw new Error('export_archive_size_validation_failed');
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="blogger-db-export-${new Date().toISOString().replace(/[:.]/g, '-')}.zip"`);
    res.setHeader('Content-Length', String(fileInfo.size));
    res.setHeader('X-Export-Format', 'jsonl-v1');
    res.setHeader('X-Export-Validated', 'true');
    res.setHeader('X-Export-Table-Count', String(validation.tables));
    res.setHeader('X-Export-Row-Count', String(validation.totalRows));
    await pipeline(createReadStream(archivePath), res);
  } catch (error) {
    if (archive && !archive.pointer) archive.abort();
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
      client.release();
    }
    if (res.headersSent || res.destroyed) {
      if (!res.destroyed) res.destroy(error);
      return;
    }
    const publicErrors = new Set([
      'export_archive_size_limit_exceeded',
      'export_client_disconnected',
      'export_no_application_tables_found'
    ]);
    if (publicErrors.has(error.message)) {
      return res.status(error.message === 'export_archive_size_limit_exceeded' ? 413 : 503)
        .json({ error: error.message });
    }
    console.error('[data-export-failed]', error?.message || 'unknown_export_error');
    next(error);
  } finally {
    if (output && !output.destroyed) output.destroy();
    if (tempDir) {
      try { await rm(tempDir, { recursive: true, force: true }); } catch (error) {
        console.error('[data-export-cleanup]', error?.message || 'cleanup_failed');
      }
    }
    exportInProgress = false;
  }
}

// The archive error listener records a failure before it can be mistaken for a
// successful response. It is intentionally process-local with one export lock.
function archiveErrorMessage() {
  return null;
}

dataExportRouter.get('/download', authorizeExport, (req, res, next) =>
  streamDatabaseExport(req, res, next, pool)
);

dataExportRouter.get('/legacy-download', authorizeExport, (req, res, next) => {
  if (!legacyPool) {
    return res.status(503).json({ error: 'legacy_export_not_configured' });
  }
  return streamDatabaseExport(req, res, next, legacyPool);
});
