import express from 'express';
import archiver from 'archiver';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { query } from './db.js';
import { sha256, safeEqual, decryptSecret, encryptSecret } from './security.js';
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
  client.on('tokens', async tokens => {
    try {
      await query(
        `UPDATE oauth_tokens SET
          encrypted_access_token=COALESCE($1,encrypted_access_token),
          encrypted_refresh_token=COALESCE($2,encrypted_refresh_token),
          token_expiry=COALESCE($3,token_expiry), updated_at=now()
         WHERE user_id=$4`,
        [tokens.access_token ? encryptSecret(tokens.access_token) : null,
         tokens.refresh_token ? encryptSecret(tokens.refresh_token) : null,
         tokens.expiry_date ? new Date(tokens.expiry_date) : null, userId]
      );
    } catch (error) {
      console.error('[admin-backup-token-refresh]', error.message);
    }
  });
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

    const tablesResult = await query(
      `SELECT table_schema, table_name
       FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE'
       ORDER BY table_name`
    );
    const columnsResult = await query(
      `SELECT table_schema, table_name, ordinal_position, column_name,
              data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema='public'
       ORDER BY table_name, ordinal_position`
    );
    const constraintsResult = await query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name,
              tc.constraint_type, pg_get_constraintdef(c.oid, true) AS definition
       FROM information_schema.table_constraints tc
       JOIN pg_constraint c ON c.conname=tc.constraint_name
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=tc.table_schema
       WHERE tc.table_schema='public'
       ORDER BY tc.table_name, tc.constraint_name`
    );

    res.status(200);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="blogger-admin-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip"');

    const archive = archiver('zip', { zlib: { level: 6 } });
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

    for (const table of tablesResult.rows) {
      const schema = quoteIdentifier(table.table_schema);
      const name = quoteIdentifier(table.table_name);
      const data = await query(`SELECT * FROM ${schema}.${name}`);
      const file = 'database/tables/' + table.table_name + '.json';
      appendJson(archive, manifest, file, { table: table.table_name, rowCount: data.rowCount, rows: data.rows });
      manifest.tables.push({ name: table.table_name, rows: data.rowCount, file });
    }

    const bloggerAuth = await authForBackup(req.admin.id);
    const bloggerBlogs = await listBlogs(bloggerAuth);
    manifest.blogger.blogs = bloggerBlogs.length;
    for (const blog of bloggerBlogs) {
      const [posts, pages] = await Promise.all([
        listPosts(bloggerAuth, blog.blogger_blog_id),
        listPages(bloggerAuth, blog.blogger_blog_id)
      ]);
      const base = 'blogger/' + String(blog.blogger_blog_id).replace(/[^a-zA-Z0-9_-]/g, '_');
      appendJson(archive, manifest, base + '/articles.json', { blog, type: 'articles', count: posts.length, items: posts });
      appendJson(archive, manifest, base + '/pages.json', { blog, type: 'pages', count: pages.length, items: pages });
      manifest.blogger.articles += posts.length;
      manifest.blogger.pages += pages.length;
    }

    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    await archive.finalize();
  } catch (error) {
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
