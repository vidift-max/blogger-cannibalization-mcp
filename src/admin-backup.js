import express from 'express';
import archiver from 'archiver';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { pool, query } from './db.js';
import { sha256, safeEqual, decryptSecret } from './security.js';
import { oauthClient, listBlogs, iteratePostBatches, iteratePageBatches } from './blogger.js';

export const adminBackupRouter = express.Router();
const lastExportByUser = new Map();
const BATCH_SIZE = 10;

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
  return client;
}

function quoteIdentifier(value) {
  return '"' + String(value).replace(/"/g, '""') + '"';
}

async function appendJson(archive, manifest, file, value) {
  // Materializa apenas uma entrada por vez em disco temporário. Isso evita que
  // archiver mantenha strings/Buffer grandes na heap do processo Node.
  const content = JSON.stringify(value);
  const checksum = createHash('sha256').update(content).digest('hex');
  const tempFile = path.join(tmpdir(), `admin-backup-${randomUUID()}.json`);
  try {
    await fs.writeFile(tempFile, content, 'utf8');
    const entryDone = new Promise((resolve, reject) => {
      const onEntry = () => { cleanup(); resolve(); };
      const onError = error => { cleanup(); reject(error); };
      const cleanup = () => {
        archive.off('entry', onEntry);
        archive.off('error', onError);
      };
      archive.once('entry', onEntry);
      archive.once('error', onError);
    });
    archive.file(tempFile, { name: file });
    await entryDone;
    manifest.checksums.push({ file, sha256: checksum });
  } finally {
    try { await fs.unlink(tempFile); } catch {}
  }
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
    const allowlist = (process.env.ADMIN_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
    if (!allowlist.length || !allowlist.includes(String(session.rows[0].email).toLowerCase())) {
      return res.status(403).json({ error: 'admin_not_configured_or_forbidden' });
    }
    req.admin = session.rows[0];
    next();
  } catch (error) { next(error); }
}

function requireAdmin(req, res, next) {
  requireAdminSession(req, res, () => {
    const csrf = req.get('x-csrf-token');
    if (!csrf || !safeEqual(sha256(csrf), req.admin.csrf_hash)) return res.status(403).json({ error: 'csrf_invalid' });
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
  let archive;
  try {
    const now = Date.now();
    const key = String(req.admin.id);
    const previous = lastExportByUser.get(key) || 0;
    if (now - previous < 5 * 60 * 1000) {
      return res.status(429).json({ error: 'backup_rate_limited', retryAfterSeconds: Math.ceil((5 * 60 * 1000 - (now - previous)) / 1000) });
    }
    lastExportByUser.set(key, now);

    await query(
      'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
      [req.admin.id, 'admin_database_backup_started', JSON.stringify({ format: 'zip-json', scope: 'public-schema' })]
    );

    // Valida o Blogger antes de abrir a transação PostgreSQL de leitura.
    const bloggerAuth = await authForBackup(req.admin.id);
    const bloggerBlogs = await listBlogs(bloggerAuth);

    dbClient = await pool.connect();
    await dbClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    dbTransaction = true;

    // A exportação só prossegue se o cadastro local e a lista viva do Blogger
    // concordarem. Isso evita um ZIP aparentemente completo que omita um blog.
    const registeredBlogsResult = await dbClient.query(
      'SELECT blogger_blog_id FROM blogs WHERE user_id=$1 ORDER BY blogger_blog_id',
      [req.admin.id]
    );
    const registeredBlogIds = new Set(registeredBlogsResult.rows.map(row => String(row.blogger_blog_id)));
    const liveBlogIds = new Set(bloggerBlogs.map(blog => String(blog.blogger_blog_id)));
    const missingFromBlogger = [...registeredBlogIds].filter(id => !liveBlogIds.has(id));
    const missingFromDatabase = [...liveBlogIds].filter(id => !registeredBlogIds.has(id));
    if (missingFromBlogger.length || missingFromDatabase.length) {
      const error = new Error(
        'Cadastro de blogs divergente entre PostgreSQL e Blogger. Sincronize a lista de blogs e gere o backup novamente.'
      );
      error.status = 409;
      error.code = 'BLOG_CATALOG_MISMATCH';
      throw error;
    }

    const tablesResult = await dbClient.query(
      `SELECT table_schema, table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`
    );
    const columnsResult = await dbClient.query(
      `SELECT table_schema, table_name, ordinal_position, column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position`
    );
    const constraintsResult = await dbClient.query(
      `SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type,
              pg_get_constraintdef(c.oid, true) AS definition
       FROM information_schema.table_constraints tc
       JOIN pg_constraint c ON c.conname=tc.constraint_name
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace AND n.nspname=tc.table_schema
       WHERE tc.table_schema='public' ORDER BY tc.table_name, tc.constraint_name`
    );

    archive = archiver('zip', { zlib: { level: 3 } });
    archive.on('warning', error => { if (error.code !== 'ENOENT') res.destroy(error); });
    archive.on('error', error => res.destroy(error));
    res.status(200);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="blogger-admin-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip"');
    archive.pipe(res);

    const manifest = {
      format: 'blogger-admin-data-export',
      formatVersion: 2,
      generatedAt: new Date().toISOString(),
      generatedBy: req.admin.email,
      databaseScope: 'PostgreSQL public schema: table data plus schema inventory',
      importantLimitations: [
        'Este pacote e uma exportacao logica em JSON; nao e um arquivo nativo pg_dump e nao pode ser restaurado com pg_restore.',
        'Nao inclui objetos fora do schema public, roles, extensoes ou configuracoes do servidor.',
        'O feed exporta artigos e paginas retornados pela API Blogger para a conta conectada; outros recursos do Blogger nao sao incluidos.',
        'A tabela oauth_tokens contem tokens criptografados e deve ser tratada como dado altamente sensivel.',
        'Cada entrada JSON e materializada em disco temporario antes de entrar no ZIP para limitar o uso de memoria.'
      ],
      tables: [],
      checksums: [],
      complete: false,
      completedAt: null,
      blogger: {
        blogs: bloggerBlogs.length,
        articles: 0,
        pages: 0,
        collectionStatus: 'running',
        perBlog: []
      }
    };

    await appendJson(archive, manifest, 'database/schema-inventory.json', {
      columns: columnsResult.rows,
      constraints: constraintsResult.rows
    });

    for (const table of tablesResult.rows) {
      const relation = quoteIdentifier(table.table_schema) + '.' + quoteIdentifier(table.table_name);
      await dbClient.query(`DECLARE admin_backup_cursor NO SCROLL CURSOR FOR SELECT * FROM ${relation}`);
      const tableInfo = { name: table.table_name, rows: 0, files: [] };
      let part = 0;
      while (true) {
        const batch = await dbClient.query(`FETCH FORWARD ${BATCH_SIZE} FROM admin_backup_cursor`);
        if (!batch.rows.length) break;
        part += 1;
        tableInfo.rows += batch.rows.length;
        const file = 'database/tables/' + table.table_name + '/part-' + String(part).padStart(5, '0') + '.json';
        await appendJson(archive, manifest, file, { table: table.table_name, part, rows: batch.rows.length, rowsData: batch.rows });
        tableInfo.files.push(file);
      }
      await dbClient.query('CLOSE admin_backup_cursor');
      manifest.tables.push(tableInfo);
    }

    await dbClient.query('COMMIT');
    dbTransaction = false;
    dbClient.release();
    dbClient = null;

    // Registra cada blog antes de coletar conteúdo. Os iteradores também
    // emitem páginas vazias, permitindo provar que o blog foi consultado.
    for (const blog of bloggerBlogs) {
      const base = 'blogger/' + String(blog.blogger_blog_id).replace(/[^a-zA-Z0-9_-]/g, '_');
      const blogInfo = {
        blogger_blog_id: String(blog.blogger_blog_id),
        name: blog.name,
        url: blog.url,
        status: 'collecting',
        articles: 0,
        pages: 0,
        articlePages: 0,
        pagePages: 0,
        articlesStatus: 'pending',
        pagesStatus: 'pending'
      };
      manifest.blogger.perBlog.push(blogInfo);

      try {
        let postPart = 0;
        for await (const items of iteratePostBatches(bloggerAuth, blog.blogger_blog_id, 10)) {
          postPart += 1;
          blogInfo.articlePages += 1;
          blogInfo.articles += items.length;
          manifest.blogger.articles += items.length;
          const file = base + '/articles/part-' + String(postPart).padStart(5, '0') + '.json';
          await appendJson(archive, manifest, file, { blog, type: 'articles', part: postPart, count: items.length, items });
        }
        blogInfo.articlesStatus = 'complete';

        let pagePart = 0;
        for await (const items of iteratePageBatches(bloggerAuth, blog.blogger_blog_id, 10)) {
          pagePart += 1;
          blogInfo.pagePages += 1;
          blogInfo.pages += items.length;
          manifest.blogger.pages += items.length;
          const file = base + '/pages/part-' + String(pagePart).padStart(5, '0') + '.json';
          await appendJson(archive, manifest, file, { blog, type: 'pages', part: pagePart, count: items.length, items });
        }
        blogInfo.pagesStatus = 'complete';
        blogInfo.status = 'complete';
      } catch (error) {
        blogInfo.status = 'failed';
        blogInfo.errorCode = String(error.code || error.response?.status || 'BLOGGER_EXPORT_FAILED');
        manifest.blogger.collectionStatus = 'failed';
        throw error;
      }
    }

    manifest.blogger.collectionStatus = 'complete';
    manifest.complete = true;
    manifest.completedAt = new Date().toISOString();

    const manifestContent = JSON.stringify(manifest, null, 2);
    archive.append(manifestContent, { name: 'manifest.json' });
    await archive.finalize();

    await query(
      'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
      [req.admin.id, 'admin_database_backup_completed', JSON.stringify({
        format: 'zip-json',
        complete: manifest.complete,
        blogs: manifest.blogger.blogs,
        articles: manifest.blogger.articles,
        pages: manifest.blogger.pages
      })]
    );
  } catch (error) {
    if (dbClient) {
      if (dbTransaction) { try { await dbClient.query('ROLLBACK'); } catch {} }
      dbClient.release();
    }
    if (res.headersSent) {
      if (archive) archive.abort();
      return res.destroy(error);
    }
    next(error);
  }
});

adminBackupRouter.get('/status', requireAdmin, async (_req, res, next) => {
  try {
    const result = await query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY table_name`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      enabled: true,
      format: 'zip-json',
      tables: result.rows.map(row => row.table_name),
      note: 'Exportacao logica de dados e inventario do schema; nao substitui pg_dump.'
    });
  } catch (error) { next(error); }
});
