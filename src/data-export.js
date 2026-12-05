import express from 'express';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pool } from './db.js';
import { sha256 } from './security.js';

export const dataExportRouter = express.Router();

// Every query is explicitly scoped to the authenticated owner. Never export
// rows belonging to another account or orphaned global audit events.
const EXPORT_QUERIES = {
  app_users: 'SELECT * FROM app_users WHERE id=$1 AND id>$2 ORDER BY id LIMIT $3',
  blogs: 'SELECT * FROM blogs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  posts: 'SELECT * FROM posts WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  post_backups: 'SELECT * FROM post_backups WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  analysis_runs: 'SELECT * FROM analysis_runs WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  audit_events: 'SELECT * FROM audit_events WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batches: 'SELECT * FROM correction_batches WHERE user_id=$1 AND id>$2 ORDER BY id LIMIT $3',
  correction_batch_items: `SELECT item.* FROM correction_batch_items item
    JOIN correction_batches batch ON batch.id=item.batch_id
    WHERE batch.user_id=$1 AND item.id>$2
    ORDER BY item.id LIMIT $3`
};
const TABLES = Object.keys(EXPORT_QUERIES);

// Keep both the PostgreSQL page and the ZIP entry buffer bounded on small
// Render instances. Rows are serialized as they are read, not accumulated.
const PAGE_SIZE = 100;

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
      `SELECT u.id
       FROM user_sessions s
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

dataExportRouter.get('/download', authorizeExport, async (req, res, next) => {
  let client;
  let archive;
  let clientDisconnected = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    const userCheck = await client.query(
      'SELECT id FROM app_users WHERE id=$1',
      [req.exportUserId]
    );
    if (!userCheck.rowCount) {
      await client.query('ROLLBACK');
      client.release();
      client = null;
      return res.status(404).json({ error: 'export_user_not_found' });
    }

    const columns = await client.query(
      `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [TABLES]
    );

    archive = (await import('archiver')).default('zip', {
      // Level 1 reduces CPU and transient memory pressure on the free instance.
      zlib: { level: 1 }
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="blogger-db-export-${timestamp}.zip"`
    );
    res.setHeader('X-Export-Format', 'jsonl-v1');

    archive.on('warning', error => {
      if (error.code !== 'ENOENT') {
        console.error('[data-export-warning]', error.message);
        if (!res.destroyed) res.destroy(error);
      }
    });
    archive.on('error', error => {
      console.error('[data-export-error]', error.message);
      if (!res.destroyed) res.destroy(error);
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        if (archive) archive.abort();
      }
    });
    archive.pipe(res);

    const manifest = {
      format: 'blogger-database-export',
      version: 1,
      created_at: new Date().toISOString(),
      user_id: req.exportUserId,
      tables: TABLES,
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
    for (const table of TABLES) {
      const rowStream = Readable.from((async function* () {
        let lastId = 0;
        let total = 0;
        const hash = createHash('sha256');
        while (true) {
          const result = await client.query(
            EXPORT_QUERIES[table],
            [req.exportUserId, lastId, PAGE_SIZE]
          );
          if (!result.rowCount) break;

          for (const row of result.rows) {
            const line = JSON.stringify(row) + '\n';
            hash.update(line);
            yield line;
          }

          total += result.rowCount;
          lastId = Number(result.rows[result.rows.length - 1].id);
          if (result.rowCount < PAGE_SIZE) break;
        }
        counts[table] = total;
        checksums[table] = hash.digest('hex');
      })());
      archive.append(rowStream, { name: `data/${table}.jsonl` });
    }

    // Archiver consumes entries in order, so this stream sees all completed
    // table counts without buffering any table's JSONL contents in memory.
    archive.append(Readable.from((async function* () {
      const rowCounts = {
        created_at: new Date().toISOString(),
        row_counts: counts,
        sha256: checksums,
        total_rows: Object.values(counts).reduce((sum, count) => sum + count, 0)
      };
      yield JSON.stringify(rowCounts, null, 2);
    })()), { name: 'row-counts.json' });

    await archive.finalize();
    if (clientDisconnected) throw new Error('export_client_disconnected');
    await client.query('COMMIT');
    client.release();
    client = null;
  } catch (error) {
    if (archive && !archive.destroyed) archive.abort();
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
      client.release();
    }
    if (res.headersSent) {
      if (!res.destroyed) res.destroy(error);
      return;
    }
    next(error);
  }
});
