import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/admin-backup.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../private/admin-backup.html', import.meta.url), 'utf8');
const indexSource = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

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
  assert.ok(source.includes('iteratePostBatches(bloggerAuth'));
  assert.ok(source.includes('iteratePageBatches(bloggerAuth'));
  assert.ok(source.includes('for await (const items of iteratePostBatches'));
  assert.ok(source.includes('for await (const items of iteratePageBatches'));
  assert.ok(source.includes('BLOG_CATALOG_MISMATCH'));
  assert.ok(source.includes('registeredBlogsResult'));
  assert.ok(source.includes('admin_database_backup_completed'));
  assert.ok(source.includes('complete: true'));
  assert.ok(source.includes('perBlog: []'));
  assert.ok(source.includes('articlesStatus'));
  assert.ok(source.includes('pagesStatus'));
  assert.ok(!source.includes('const databaseFiles') && !source.includes('const bloggerFiles'));
  assert.ok(!source.includes('UPDATE oauth_tokens'));
  assert.doesNotMatch(source, /DROP TABLE|TRUNCATE TABLE|DELETE FROM (?!audit_events)/i);
});


test('catalog mismatch is returned as an actionable HTTP 409', () => {
  assert.ok(indexSource.includes("err.code === 'BLOG_CATALOG_MISMATCH'"));
  assert.ok(indexSource.includes("error: 'blog_catalog_mismatch'"));
  assert.ok(indexSource.includes('res.status(409)'));
  assert.ok(indexSource.includes('Abra a lista de blogs para sincronizar'));
});

test('backup package declares limitations and sensitive OAuth content', () => {
  assert.ok(source.includes('nao e um arquivo nativo pg_dump'));
  assert.ok(source.includes('oauth_tokens'));
  assert.match(page, /não é um backup nativo pg_dump|não um backup nativo pg_dump/);
  assert.ok(page.includes('tokens OAuth criptografados'));
});

test('admin page calls protected status and export endpoints with CSRF', () => {
  assert.ok(page.includes('/api/admin-backup/status'));
  assert.ok(page.includes('/api/admin-backup/export'));
  assert.ok(page.includes('x-csrf-token'));
  assert.ok(page.includes('noindex,nofollow'));
  assert.ok(page.includes('conexão foi interrompida'));
});
test('Blogger backup iterators page content instead of collecting entire blogs', async () => {
  const blogger = readFileSync(new URL('../src/blogger.js', import.meta.url), 'utf8');
  assert.ok(blogger.includes('export async function* iteratePostBatches'));
  assert.ok(blogger.includes('export async function* iteratePageBatches'));
  assert.ok(blogger.includes('maxResults: Math.min(500, Math.max(1, batchSize))'));
  assert.ok(blogger.includes('maxResults: 500'));
  assert.ok(blogger.includes('pageToken = r.data.nextPageToken'));
  assert.ok(blogger.includes('Limite de paginação da lista de blogs atingido'));
  assert.equal(blogger.split('yield items').length - 1, 2, 'iteradores devem registrar inclusive páginas vazias');
});
