import express from 'express';
import { pool } from './db.js';
import { sha256 } from './security.js';

export const dataExportRouter = express.Router();

const TABLES = [
  'app_users',
  'blogs',
  'posts',
  'post_backups',
  'analysis_runs',
  'audit_events',
  'correction_batches',
  'correction_batch_items'
];

const PAGE_SIZE = 200;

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
  try {
    client = await pool.connect();
    await client.query('BEGIN READ ONLY');

    const userCheck = await client.query(
      'SELECT id FROM app_users WHERE id=$1',
      [req.exportUserId]
    );
    if (!userCheck.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'export_user_not_found' });
    }

    const columns = await client.query(
      `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY($1::text[])
       ORDER BY table_name, ordinal_position`,
      [TABLES]
    );

    const archive = (await import('archiver')).default('zip', {
      zlib: { level: 6 }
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
        res.destroy(error);
      }
    });
    archive.on('error', error => {
      console.error('[data-export-error]', error.message);
      res.destroy(error);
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
    for (const table of TABLES) {
      let lastId = 0;
      let total = 0;
      const chunks = [];
      while (true) {
        const result = await client.query(
          `SELECT * FROM "${table}" WHERE id > $1 ORDER BY id ASC LIMIT $2`,
          [lastId, PAGE_SIZE]
        );
        if (!result.rowCount) break;
        const lines = result.rows.map(row => JSON.stringify(row)).join('\n') + '\n';
        chunks.push(lines);
        total += result.rowCount;
        lastId = Number(result.rows[result.rows.length - 1].id);
        if (result.rowCount < PAGE_SIZE) break;
      }
      archive.append(chunks.join(''), { name: `data/${table}.jsonl` });
      counts[table] = total;
    }

    archive.append(JSON.stringify({
      created_at: new Date().toISOString(),
      row_counts: counts,
      total_rows: Object.values(counts).reduce((sum, count) => sum + count, 0)
    }, null, 2), { name: 'row-counts.json' });

    await client.query('COMMIT');
    client.release();
    client = null;
    await archive.finalize();
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch {}
      client.release();
    }
    next(error);
  }
});
