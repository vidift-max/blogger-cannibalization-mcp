import express from 'express';
import archiver from 'archiver';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pool, query } from './db.js';
import { sha256, safeEqual, decryptSecret } from './security.js';
import { oauthClient, listBlogs, listPosts, listPages } from './blogger.js';

export const adminBackupRouter = express.Router();
const lastExportByUser = new Map();

async function authForBackup(userId) {
  const result = await query('SELECT * FROM oauth_tokens WHERE user_id=$1', [userId]);
  if (!result.rowCount) throw new Error('Conexão Google Blogger não encontrada para exportar o feed.');
  const row = result.rows[0];
  const client = oauthClient();
  client.setCredentials({
    access_token: decryptSecret(row.encrypted_access_token),
    refresh_token: decryptSecret(row.encrypted_refresh_token),
    expiry_date: row.token_expiry ? new Date(row.token_expiry).getTime() : undefined
  });
  // O token renovado permanece apenas em memória durante a exportação.
  // Não persistimos alterações de OAuth no banco durante o backup.

  return client;
}

function appendJson(archive, manifest, file, value) {
  const content = JSON.stringify(value);
  archive.append(content, { name: file });
  manifest.checksums.push({ file, sha256: createHash('sha256').update(content).digest('hex') });
}

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

async function requireAdminSession(req, res, next) {
  try {
    const sid = req.cookies?.sid;
    if (!sid) return res.status(401).json({ error: 'not_authenticated' });

    const session = await query(
      `SELECT u.id,u.email,s.csrf_hash
       FROM user_sessions s
       JOIN app_users u ON u.id=s.user_id
       WHERE s.id_hash=$1 AND s.expires_at>now()`,
      [sha256(sid)]
    );
    if (!session.rowCount) return res.status(401).json({ error: 'session_expired' });

    const allowlist = (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map(value => value.trim().toLowerCase())
      .filter(Boolean);
    if (!allowlist.length || !allowlist.includes(String(session.rows[0].email).toLowerCase())) {
      return res.status(403).json({ error: 'admin_not_configured_or_forbidden' });
    }

    req.admin = session.rows[0];
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdmin(req, res, next) {
  requireAdminSession(req, res, () => {
    const csrf = req.get('x-csrf-token');
    if (!csrf || !safeEqual(sha256(csrf), req.admin.csrf_hash)) {
      return res.status(403).json({ error: 'csrf_invalid' });
    }
    next();
  });
}

adminBackupRouter.get('/page', requireAdminSession, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.sendFile(path.join(process.cwd(), 'private', 'admin-backup.html'));
});

adminBackupRouter.get('/export', requireAdmin, async (req, res, next) => {
  let dbClient;
  let dbTransaction = false;
  try {
    const now = Date.now();
    const previous = lastExportByUser.get(String(req.admin.id)) || 0;
    if (now - previous < 5 * 60 * 1000) {
      return res.status(429).json({ error: 'backup_rate_limited', retryAfterSeconds: Math.ceil((5 * 60 * 1000 - (now - previous)) / 1000) });
    }
    lastExportByUser.set(String(req.admin.id), now);

    await query(
      'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
      [req.admin.id, 'admin_database_backup_started', JSON.stringify({ format: 'zip-json', scope: 'public-schema' })]
    );

    dbClient = await pool.connect();
    await dbClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    dbTransaction = true;

    const tablesResult = await dbClient.query(
      `SELECT table_schema, table_name
       FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'
       ORDER BY table_name`
    );
    const columnsResult = await dbClient.query(
      `SELECT table_schema, table_name, ordinal_position, column_name,
              data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema='public'
       ORDER BY table_name, ordinal_position`
    );
    const constraintsResult = await dbClient.query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name,
              tc.constraint_type, pg_get_constraintdef(c.oid, true) AS definition
       FROM information_schema.table_constraints tc
       JOIN pg_constraint c ON c.conname=tc.constraint_name
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=tc.table_schema
       WHERE tc.table_schema='public'
       ORDER BY tc.table_name, tc.constraint_name`
    );



    // Reunir e validar todos os dados antes de iniciar o download evita entregar
    // um ZIP truncado caso a API Blogger falhe durante a coleta.
    const databaseFiles = [];
    for (const table of tablesResult.rows) {
      const schema = quoteIdentifier(table.table_schema);
      const name = quoteIdentifier(table.table_name);
      const data = await dbClient.query(`SELECT * FROM ${schema}.${name}`);
      databaseFiles.push({
        file: 'database/tables/' + table.table_name + '.json',
        value: { table: table.table_name, rowCount: data.rowCount, rows: data.rows },
        rows: data.rowCount,
        tableName: table.table_name
      });
    }

    await dbClient.query('COMMIT');
    dbTransaction = false;
    dbClient.release();
    dbClient = null;

    const bloggerAuth = await authForBackup(req.admin.id);
    const bloggerBlogs = await listBlogs(bloggerAuth);
    const bloggerFiles = [];
    let bloggerArticles = 0;
    let bloggerPages = 0;
    for (const blog of bloggerBlogs) {
      const [posts, pages] = await Promise.all([
        listPosts(bloggerAuth, blog.blogger_blog_id),
        listPages(bloggerAuth, blog.blogger_blog_id)
      ]);
      const base = 'blogger/' + String(blog.blogger_blog_id).replace(/[^a-zA-Z0-9_-]/g, '_');
      bloggerFiles.push(
        { file: base + '/articles.json', value: { blog, type: 'articles', count: posts.length, items: posts } },
        { file: base + '/pages.json', value: { blog, type: 'pages', count: pages.length, items: pages } }
      );
      bloggerArticles += posts.length;
      bloggerPages += pages.length;
    }

    const archive = archiver('zip', { zlib: { level: 6 } });
    res.status(200);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="blogger-admin-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip"');

    archive.on('warning', error => {
      if (error.code !== 'ENOENT') res.destroy(error);
    });
    archive.on('error', error => res.destroy(error));
    archive.pipe(res);

    const manifest = {
      format: 'blogger-admin-data-export',
      formatVersion: 1,
      generatedAt: new Date().toISOString(),
      generatedBy: req.admin.email,
      databaseScope: 'PostgreSQL public schema: table data plus schema inventory',
      importantLimitations: [
        'Este pacote e uma exportacao logica em JSON; nao e um arquivo nativo pg_dump e nao pode ser restaurado com pg_restore.',
        'Nao inclui objetos fora do schema public, roles, extensoes ou configuracoes do servidor.',
        'O feed exporta artigos e paginas retornados pela API Blogger para a conta conectada; outros recursos do Blogger nao sao incluidos.',
        'A tabela oauth_tokens contem tokens criptografados e deve ser tratada como dado altamente sensivel.'
      ],
      tables: [],
      checksums: [],
      blogger: { blogs: 0, articles: 0, pages: 0 }
    };

    appendJson(archive, manifest, 'database/schema-inventory.json', {
      columns: columnsResult.rows,
      constraints: constraintsResult.rows
    });

    for (const item of databaseFiles) {
      appendJson(archive, manifest, item.file, item.value);
      manifest.tables.push({ name: item.tableName, rows: item.rows, file: item.file });
    }

    manifest.blogger = { blogs: bloggerBlogs.length, articles: bloggerArticles, pages: bloggerPages };
    for (const item of bloggerFiles) {
      appendJson(archive, manifest, item.file, item.value);
    }

    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    await archive.finalize();
  } catch (error) {
    if (dbClient) {
      if (dbTransaction) {
        try { await dbClient.query('ROLLBACK'); } catch {}
      }
      dbClient.release();
    }
    if (res.headersSent) return res.destroy(error);
    next(error);
  }
});

adminBackupRouter.get('/status', requireAdmin, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'
       ORDER BY table_name`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      enabled: true,
      format: 'zip-json',
      tables: result.rows.map(row => row.table_name),
      note: 'Exportacao logica de dados e inventario do schema; nao substitui pg_dump.'
    });
  } catch (error) {
    next(error);
  }
});
