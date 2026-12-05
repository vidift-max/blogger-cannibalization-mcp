import express from 'express';
import { PassThrough } from 'node:stream';
import { createHash } from 'node:crypto';
import { pool } from './db.js';
import { sha256 } from './security.js';
import pg from 'pg';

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
const ALL_TABLES = Object.keys(EXPORT_QUERIES);
const PAGE_SIZE = 25;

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
  let client;
  let archive;
  try {
    client = await exportPool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const userCheck = await client.query('SELECT id FROM app_users WHERE id=$1', [req.exportUserId]);
    if (!userCheck.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'export_user_not_found' });
    }
    const existingTables = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'`
    );
    const existingTableNames = new Set(existingTables.rows.map(row => row.table_name));
    const tables = ALL_TABLES.filter(table => existingTableNames.has(table));
    const columns = await client.query(
      `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [tables]
    );

    archive = (await import('archiver')).default('zip', { zlib: { level: 6 } });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="blogger-db-export-${timestamp}.zip"`);
    res.setHeader('X-Export-Format', 'jsonl-v1');
    archive.on('warning', error => {
      if (error.code !== 'ENOENT') {
        console.error('[data-export-warning]', error.message);
        res.destroy(error);
      }
    });
    archive.on('error', error => {
      console.error('[data-export-error]', error.message);
      res.destroy(error);
    });
    archive.pipe(res);
    res.on('close', () => {
      if (!res.writableEnded) archive.abort();
    });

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
    const tableStreams = new Map();
    for (const table of tables) {
      const tableStream = new PassThrough({ highWaterMark: 64 * 1024 });
      tableStreams.set(table, tableStream);
      archive.append(tableStream, { name: `data/${table}.jsonl` });
    }
    const countsStream = new PassThrough();
    archive.append(countsStream, { name: 'row-counts.json' });

    // Start ZIP consumption before writing table data. Otherwise a producer
    // can fill a PassThrough buffer and wait forever for drain while Archiver
    // is still waiting for finalize() before consuming queued entries.
    let archiveError;
    const archiveDone = archive.finalize();
    archiveDone.catch(error => { archiveError = error; });
    for (const table of tables) {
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
          for (const row of result.rows) {
            const line = JSON.stringify(row) + '\n';
            tableHash.update(line);
            bytes += Buffer.byteLength(line);
            await writeChunk(tableStream, line);
          }
          total += result.rowCount;
          lastId = Number(result.rows[result.rows.length - 1].id);
          if (result.rowCount < PAGE_SIZE) break;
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
    if (archiveError) throw archiveError;
  } catch (error) {
    if (archive) archive.abort();
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
      client.release();
    }
    if (res.headersSent || res.destroyed) {
      if (!res.destroyed) res.destroy(error);
      return;
    }
    next(error);
  }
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
