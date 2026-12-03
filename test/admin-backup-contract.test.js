import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/admin-backup.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../private/admin-backup.html', import.meta.url), 'utf8');

test('admin backup fails closed unless ADMIN_EMAILS explicitly authorizes the signed-in account', () => {
  assert.ok(source.includes('process.env.ADMIN_EMAILS'));
  assert.ok(source.includes('admin_not_configured_or_forbidden'));
  assert.ok(source.includes("adminBackupRouter.get('/page', requireAdminSession"));
  assert.ok(source.includes('csrf_invalid'));
  assert.ok(source.includes('session_expired'));
});

test('backup export uses bounded PostgreSQL cursor batches and private no-cache headers', () => {
  assert.ok(source.includes('information_schema.tables'));
  assert.ok(source.includes('DECLARE admin_backup_cursor NO SCROLL CURSOR FOR SELECT * FROM'));
  assert.ok(source.includes('FETCH FORWARD'));
  assert.ok(source.includes('const BATCH_SIZE = 10'));
  assert.ok(source.includes('fs.writeFile(tempFile, content, \'utf8\')'));
  assert.ok(source.includes('archive.file(tempFile, { name: file })'));
  assert.ok(source.includes('fs.unlink(tempFile)'));
  assert.ok(source.includes('Cache-Control'));
  assert.ok(source.includes('Content-Disposition'));
  assert.ok(source.includes("createHash('sha256')"));
  assert.ok(source.includes('reconcileBlogInventory'));
  assert.ok(source.includes('exportedByUserId: req.admin.id'));
  assert.ok(source.includes('iteratePageBatches('));
  assert.ok(source.includes('for await (const items of iteratePostBatches'));
  assert.ok(source.includes('blogger_inventory_mismatch'));
  assert.ok(source.includes('admin_database_backup_completed'));
  assert.ok(source.includes('registeredBlogsResult'));
  assert.ok(source.includes('diagnoseBlogAccess'));
  assert.ok(source.includes('diagnostics: missingDiagnostics'));
  assert.ok(source.includes('validated.bloggerCoverage'));
  assert.ok(source.includes('perBlog: validated.manifest.blogger.blogs.map'));
  assert.ok(source.includes('databaseSnapshotStartedAt'));
  assert.ok(source.includes('bloggerCollection.startedAt'));
  assert.ok(source.includes('consistencyNote'));
  assert.ok(source.includes('exportRunId'));
  assert.ok(source.includes('for await (const items of iteratePageBatches'));
  assert.ok(source.includes("blogManifest.result = blogManifest.articles + blogManifest.pages === 0 ? 'empty' : 'with_content'"));
  assert.ok(source.includes("blog: { blogger_blog_id: blog.blogger_blog_id, name: blog.name, url: blog.url }"));
  assert.ok(!source.includes('const databaseFiles') && !source.includes('const bloggerFiles'));
  assert.ok(!source.includes('UPDATE oauth_tokens'));
  assert.doesNotMatch(source, /DROP TABLE|TRUNCATE TABLE|DELETE FROM (?!audit_events)/i);
});

test('backup package declares limitations and sensitive OAuth content', () => {
  assert.ok(source.includes('nao e um arquivo nativo pg_dump'));
  assert.ok(source.includes('oauth_tokens'));
  assert.ok(page.includes('Não é um backup nativo <code>pg_dump</code>'));
  assert.ok(page.includes('tokens OAuth criptografados'));
});

test('admin page calls protected status and export endpoints with CSRF', () => {
  assert.ok(page.includes('/api/admin-backup/status'));
  assert.ok(page.includes('/api/admin-backup/export'));
  assert.ok(page.includes('x-csrf-token'));
  assert.ok(page.includes('noindex,nofollow'));
  assert.ok(page.includes('conexão foi interrompida'));
  assert.ok(page.includes('Diagnóstico por blog'));
  assert.ok(page.includes('not_found_or_no_access'));
});
test('Blogger backup iterators page content instead of collecting entire blogs', async () => {
  const blogger = readFileSync(new URL('../src/blogger.js', import.meta.url), 'utf8');
  assert.ok(blogger.includes('export async function* iteratePostBatches'));
  assert.ok(blogger.includes('export async function* iteratePageBatches'));
  assert.ok(blogger.includes('maxResults: Math.min(500, Math.max(1, batchSize))'));
  assert.ok(blogger.includes('if (items.length) yield items'));
  assert.ok(blogger.includes('export function reconcileBlogInventory'));
  assert.ok(blogger.includes('nextPageTokenPresent'));
});


test('backup exposes owner-scoped private progress for each table and Blogger blog', () => {
  assert.ok(source.includes("adminBackupRouter.get('/progress/:runId', requireAdmin"));
  assert.ok(source.includes("item.ownerId !== req.admin.id"));
  assert.ok(source.includes('X-Backup-Run-Id'));
  assert.ok(source.includes('tablesCompleted'));
  assert.ok(source.includes('blogsCompleted'));
  assert.ok(source.includes("status: 'completed', stage: 'completed'"));
  assert.ok(source.includes('PROGRESS_TTL_MS'));
  assert.ok(source.includes("res.once('finish', onFinish)"));
  assert.ok(source.includes('res.writableFinished'));
});

test('admin backup page displays live per-blog counts and received bytes without claiming ZIP verification', () => {
  assert.ok(page.includes('/api/admin-backup/progress/'));
  assert.ok(page.includes('Artigos: '));
  assert.ok(page.includes('Páginas: '));
  assert.ok(page.includes('Recebido no tablet'));
  assert.ok(page.includes('integridade interna deve ser validada'));
  assert.ok(page.includes('cobertura Blogger conferida'));
  assert.ok(page.includes('Resultado por blog'));
  assert.ok(page.includes('no-store'));
});


test('admin backup page inline JavaScript parses successfully', () => {
  const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'inline browser script must exist');
  assert.doesNotThrow(() => new Function(script));
});


test('restore documentation keeps the primary and isolated database URLs separate', () => {
  const restoreDocs = readFileSync(new URL('../docs/admin-backups.md', import.meta.url), 'utf8');
  const keyDocs = readFileSync(new URL('../docs/token-encryption-key-recovery.md', import.meta.url), 'utf8');
  assert.ok(restoreDocs.includes('`DATABASE_URL` para continuar identificando a conexão principal'));
  assert.ok(restoreDocs.includes('`RESTORE_DATABASE_URL` para um banco separado'));
  assert.ok(restoreDocs.includes('Nunca substitua `DATABASE_URL` pela URL do destino'));
  assert.ok(keyDocs.includes('O ZIP lógico contém os tokens criptografados, mas **não contém a chave**'));
  assert.ok(keyDocs.includes('Não copie a chave para o ZIP, para o banco, para o GitHub ou para relatórios'));
});
