import express from 'express';
import archiver from 'archiver';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import multer from 'multer';
import { readAndValidateBackupZip, MAX_UPLOAD_BYTES } from './backup-upload.js';
import { validateBackupEntries, assertRowsMatchSchema, validateOAuthTokenDecryption } from './backup-restore.js';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { pool, query } from './db.js';
import { sha256, safeEqual, decryptSecret } from './security.js';
import { oauthClient, listBlogs, reconcileBlogInventory, diagnoseBlogAccess, iteratePostBatches, iteratePageBatches } from './blogger.js';
import { applyExportProgressPatch } from './admin-backup-progress.js';

export const adminBackupRouter = express.Router();
const lastExportByUser = new Map();
const exportProgress = new Map();
const PROGRESS_TTL_MS = 30 * 60 * 1000;
const BATCH_SIZE = 10;
const backupUpload = multer({
  dest: path.join(tmpdir(), 'blogger-admin-backup-uploads'),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/zip' || file.originalname.toLowerCase().endsWith('.zip'))
});

function updateExportProgress(runId, patch) {
  const current = exportProgress.get(runId);
  if (!current) return;
  applyExportProgressPatch(current, patch);
  current.updatedAt = new Date().toISOString();
}
function pruneExportProgress() {
  const cutoff = Date.now() - PROGRESS_TTL_MS;
  for (const [id, item] of exportProgress) {
    if (Date.parse(item.updatedAt || item.startedAt) < cutoff) exportProgress.delete(id);
  }
}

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

adminBackupRouter.post('/validate', requireAdmin, (req, res, next) => {
  backupUpload.single('backup')(req, res, async error => {
    let filePath = req.file?.path;
    let backupTempDir;
    try {
      if (error) {
        if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'backup_too_large', message: 'O ZIP excede o limite de 64 MB.' });
        }
        return res.status(400).json({ error: 'backup_upload_rejected', message: error.message || 'Arquivo ZIP rejeitado.' });
      }
      if (!req.file) return res.status(400).json({ error: 'backup_file_required', message: 'Selecione um arquivo ZIP.' });

      const parsed = await readAndValidateBackupZip(filePath, { requireChecksums: true });
      backupTempDir = parsed.tempDir || null;
      const validated = validateBackupEntries(parsed.files, { checksumsVerified: parsed.checksumsVerified === true, retainTableRows: false });
      assertRowsMatchSchema(validated.tableRows, validated.schema.columns);
      const oauthValidation = validateOAuthTokenDecryption(validated.tableRows, decryptSecret);
      const bloggerEntryFiles = validated.bloggerCoverage.files;
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        valid: true,
        format: validated.manifest.format,
        formatVersion: validated.manifest.formatVersion,
        fileCount: parsed.fileCount,
        compressedBytes: req.file.size,
        uncompressedBytes: parsed.totalUncompressed,
        database: {
          tables: validated.tableNames.length,
          rows: validated.totalRows
        },
        oauth: oauthValidation,
        blogger: {
          complete: true,
          blogs: validated.bloggerCoverage.blogs,
          blogDirectories: validated.bloggerCoverage.directories,
          files: bloggerEntryFiles,
          articles: validated.bloggerCoverage.articles,
          pages: validated.bloggerCoverage.pages,
          perBlog: validated.manifest.blogger.blogs.map(blog => ({
            blogger_blog_id: blog.blogger_blog_id,
            name: blog.name || 'Blog sem nome',
            status: blog.status,
            result: blog.result,
            articles: blog.articles,
            pages: blog.pages
          }))
        },
        exportRunId: validated.manifest.exportRunId || null
      });
    } catch (validationError) {
      return res.status(422).json({
        valid: false,
        error: 'backup_validation_failed',
        message: validationError.message
      });
    } finally {
      if (filePath) {
        try { await fs.unlink(filePath); } catch {}
      }
      if (backupTempDir) {
        try { await fs.rm(backupTempDir, { recursive: true, force: true }); } catch {}
      }
    }
  });
});

adminBackupRouter.get('/export', requireAdmin, async (req, res, next) => {
  let dbClient;
  let dbTransaction = false;
  let archive;
  const exportRunId = randomUUID();
  exportProgress.set(exportRunId, {
    ownerId: req.admin.id, runId: exportRunId, status: 'running',
    stage: 'validating', startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(), database: { tablesTotal: 0, tablesCompleted: 0, rows: 0 },
    blogger: { blogsTotal: 0, blogsCompleted: 0, articles: 0, pages: 0 },
    blogs: []
  });
  pruneExportProgress();
  try {
    const now = Date.now();
    const key = String(req.admin.id);
    const previous = lastExportByUser.get(key) || 0;
    if (now - previous < 5 * 60 * 1000) {
      updateExportProgress(exportRunId, { status: 'failed', stage: 'failed', error: 'backup_rate_limited' });
      return res.status(429).json({ error: 'backup_rate_limited', retryAfterSeconds: Math.ceil((5 * 60 * 1000 - (now - previous)) / 1000) });
    }
    lastExportByUser.set(key, now);

    await query(
      'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
      [req.admin.id, 'admin_database_backup_started', JSON.stringify({ format: 'zip-json', scope: 'public-schema', exportRunId })]
    );

    // Valida o Blogger antes de abrir a transação PostgreSQL de leitura.
    const bloggerAuth = await authForBackup(req.admin.id);
    const bloggerApiBlogs = await listBlogs(bloggerAuth);

    dbClient = await pool.connect();
    await dbClient.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    dbTransaction = true;
    const databaseSnapshotStartedAt = new Date().toISOString();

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

    // The database inventory is authoritative. Never silently export only the
    // subset currently returned by the Blogger account listing.
    const registeredBlogsResult = await dbClient.query(
      `SELECT blogger_blog_id, name, url
       FROM blogs WHERE user_id=$1 ORDER BY blogger_blog_id`,
      [req.admin.id]
    );
    const blogInventory = reconcileBlogInventory(
      registeredBlogsResult.rows,
      bloggerApiBlogs
    );
    if (blogInventory.missingBlogIds.length) {
      updateExportProgress(exportRunId, { status: 'failed', stage: 'failed', error: 'blogger_inventory_mismatch' });
      const missingDiagnostics = await Promise.all(
        blogInventory.missingBlogIds.map(blogId =>
          diagnoseBlogAccess(bloggerAuth, blogId)
        )
      );
      await dbClient.query('ROLLBACK');
      dbTransaction = false;
      dbClient.release();
      dbClient = null;
      await query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.admin.id, 'admin_database_backup_failed', JSON.stringify({
          exportRunId,
          reason: 'blogger_inventory_mismatch',
          missingBlogIds: blogInventory.missingBlogIds,
          diagnostics: missingDiagnostics,
          registeredBlogs: registeredBlogsResult.rowCount,
          apiVisibleBlogs: bloggerApiBlogs.length
        })]
      );
      return res.status(409).json({
        error: 'blogger_inventory_mismatch',
        message: 'A exportação foi interrompida porque um ou mais blogs registrados no banco não apareceram na lista da conta Blogger. Nenhum ZIP incompleto foi entregue.',
        registeredBlogs: registeredBlogsResult.rowCount,
        apiVisibleBlogs: bloggerApiBlogs.length,
        missingBlogIds: blogInventory.missingBlogIds,
        diagnostics: missingDiagnostics
      });
    }
    const exportBlogs = blogInventory.blogs;
    const progress = exportProgress.get(exportRunId);
    progress.stage = 'database';
    progress.database.tablesTotal = tablesResult.rows.length;
    progress.blogger.blogsTotal = exportBlogs.length;
    progress.blogs = exportBlogs.map(blog => ({
      id: blog.blogger_blog_id, name: blog.name, status: 'pending', articles: 0, pages: 0
    }));

    archive = archiver('zip', { zlib: { level: 3 } });
    archive.on('warning', error => { if (error.code !== 'ENOENT' && !res.destroyed) res.destroy(error); });
    archive.on('error', error => { if (!res.destroyed) res.destroy(error); });
    res.status(200);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Backup-Run-Id', exportRunId);
    res.setHeader('Access-Control-Expose-Headers', 'X-Backup-Run-Id');
    res.setHeader('Content-Disposition', 'attachment; filename="blogger-admin-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '.zip"');
    archive.pipe(res);

    const manifest = {
      format: 'blogger-admin-data-export',
      formatVersion: 2,
      generatedAt: new Date().toISOString(),
      generatedBy: req.admin.email,
      exportedByUserId: req.admin.id,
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
      exportRunId,
      completedAt: null,
      consistencyNote: 'O snapshot PostgreSQL e a coleta do Blogger ocorrem em etapas sequenciais; alterações feitas no Blogger durante a exportação podem não representar o mesmo instante do snapshot do banco.',
      databaseSnapshot: {
        isolationLevel: 'REPEATABLE READ READ ONLY',
        startedAt: databaseSnapshotStartedAt,
        completedAt: null
      },
      bloggerCollection: { startedAt: null, completedAt: null },
      blogger: {
        registeredBlogs: exportBlogs.length,
        apiVisibleBlogs: bloggerApiBlogs.length,
        articles: 0,
        pages: 0,
        completed: false,
        unregisteredApiBlogIds: blogInventory.unregisteredApiBlogIds,
        blogs: exportBlogs.map(blog => ({
          blogger_blog_id: blog.blogger_blog_id,
          name: blog.name,
          url: blog.url,
          status: 'pending',
          result: 'pending',
          articles: 0,
          pages: 0,
          pagination: {
            articles: { pages: [], completed: false },
            pages: { pages: [], completed: false }
          }
        }))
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
      progress.database.tablesCompleted += 1;
      progress.database.rows += tableInfo.rows;
      updateExportProgress(exportRunId, { database: { ...progress.database } });
    }

    await dbClient.query('COMMIT');
    manifest.databaseSnapshot.completedAt = new Date().toISOString();
    dbTransaction = false;
    dbClient.release();
    dbClient = null;

    // Exporta todos os blogs registrados e grava evidência de cada página da API.
    manifest.bloggerCollection.startedAt = new Date().toISOString();
    progress.stage = 'blogger';
    updateExportProgress(exportRunId, { stage: 'blogger' });
    for (const blog of exportBlogs) {
      const blogProgress = progress.blogs.find(item => item.id === blog.blogger_blog_id);
      blogProgress.status = 'processing';
      updateExportProgress(exportRunId, { blogs: progress.blogs.map(item => ({ ...item })) });
      const blogManifest = manifest.blogger.blogs.find(
        item => item.blogger_blog_id === blog.blogger_blog_id
      );
      const base = 'blogger/' + String(blog.blogger_blog_id).replace(/[^a-zA-Z0-9_-]/g, '_');
      let postPart = 0;
      for await (const items of iteratePostBatches(
        bloggerAuth,
        blog.blogger_blog_id,
        10,
        evidence => blogManifest.pagination.articles.pages.push(evidence)
      )) {
        postPart += 1;
        blogManifest.articles += items.length;
        manifest.blogger.articles += items.length;
        blogProgress.articles = blogManifest.articles;
        progress.blogger.articles += items.length;
        updateExportProgress(exportRunId, {
          blogger: { ...progress.blogger }, blogs: progress.blogs.map(item => ({ ...item }))
        });
        const file = base + '/articles/part-' + String(postPart).padStart(5, '0') + '.json';
        await appendJson(archive, manifest, file, {
          blog: { blogger_blog_id: blog.blogger_blog_id, name: blog.name, url: blog.url },
          type: 'articles', part: postPart, count: items.length, items
        });
      }
      blogManifest.pagination.articles.completed = true;

      let pagePart = 0;
      for await (const items of iteratePageBatches(
        bloggerAuth,
        blog.blogger_blog_id,
        10,
        evidence => blogManifest.pagination.pages.pages.push(evidence)
      )) {
        pagePart += 1;
        blogManifest.pages += items.length;
        manifest.blogger.pages += items.length;
        blogProgress.pages = blogManifest.pages;
        progress.blogger.pages += items.length;
        updateExportProgress(exportRunId, {
          blogger: { ...progress.blogger }, blogs: progress.blogs.map(item => ({ ...item }))
        });
        const file = base + '/pages/part-' + String(pagePart).padStart(5, '0') + '.json';
        await appendJson(archive, manifest, file, {
          blog: { blogger_blog_id: blog.blogger_blog_id, name: blog.name, url: blog.url },
          type: 'pages', part: pagePart, count: items.length, items
        });
      }
      blogManifest.pagination.pages.completed = true;
      blogManifest.result = blogManifest.articles + blogManifest.pages === 0 ? 'empty' : 'with_content';
      blogManifest.status = 'complete';
      blogProgress.result = blogManifest.result;
      blogProgress.status = 'complete';
      progress.blogger.blogsCompleted += 1;
      updateExportProgress(exportRunId, {
        blogger: { ...progress.blogger }, blogs: progress.blogs.map(item => ({ ...item }))
      });
    }
    manifest.blogger.completed = true;
    manifest.bloggerCollection.completedAt = new Date().toISOString();
    manifest.completedAt = manifest.bloggerCollection.completedAt;
    updateExportProgress(exportRunId, {
      status: 'running', stage: 'finalizing', completedAt: manifest.completedAt
    });

    const manifestContent = JSON.stringify(manifest, null, 2);
    archive.append(manifestContent, { name: 'manifest.json' });
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        res.off('finish', onFinish);
        res.off('close', onClose);
        res.off('error', onError);
      };
      const onFinish = () => { cleanup(); resolve(); };
      const onClose = () => {
        cleanup();
        if (res.writableFinished) resolve();
        else reject(new Error('O cliente encerrou a conexão antes de receber o ZIP completo.'));
      };
      const onError = error => { cleanup(); reject(error); };
      res.once('finish', onFinish);
      res.once('close', onClose);
      res.once('error', onError);
      archive.finalize();
    });
    updateExportProgress(exportRunId, { status: 'completed', stage: 'completed' });
    try {
      await query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.admin.id, 'admin_database_backup_completed', JSON.stringify({
          exportRunId: manifest.exportRunId,
          registeredBlogs: manifest.blogger.registeredBlogs,
          articles: manifest.blogger.articles,
          pages: manifest.blogger.pages
        })]
      );
    } catch (auditError) {
      console.error('[backup-audit-completion]', auditError.message);
    }
  } catch (error) {
    updateExportProgress(exportRunId, {
      status: 'failed', stage: 'failed',
      error: String(error?.message || 'Falha desconhecida').slice(0, 300)
    });
    try {
      await query(
        'INSERT INTO audit_events(user_id,event_type,details) VALUES($1,$2,$3)',
        [req.admin?.id || null, 'admin_database_backup_failed', JSON.stringify({
          exportRunId,
          message: String(error?.message || 'unknown_error').slice(0, 300)
        })]
      );
    } catch {}
    if (dbClient) {
      if (dbTransaction) { try { await dbClient.query('ROLLBACK'); } catch {} }
      dbClient.release();
    }
    if (res.headersSent) {
      if (archive) archive.abort();
      if (!res.destroyed) res.destroy(error);
      return;
    }
    next(error);
  }
});

adminBackupRouter.get('/progress/:runId', requireAdmin, (req, res) => {
  const item = exportProgress.get(req.params.runId);
  if (!item || item.ownerId !== req.admin.id) return res.status(404).json({ error: 'progress_not_found' });
  const { ownerId, ...safeProgress } = item;
  res.setHeader('Cache-Control', 'no-store, private');
  res.json(safeProgress);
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
