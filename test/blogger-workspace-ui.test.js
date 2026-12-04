import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const blogger = readFileSync(new URL('../src/blogger.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');

test('Blogger workspace loads its responsive navigation assets', () => {
  assert.match(html, /blogger-shell\.css/);
  assert.match(html, /blogger-shell\.js/);
  assert.match(html, /id="blogSelect"/);
  assert.match(html, /id="conteudo"/);
  assert.match(html, /id="paginas"/);
  assert.match(html, /id="estrutura"/);
});

test('workspace uses only synchronization and analysis routes present in the current API', () => {
  assert.match(html, /\/blogs\/'\+encodeURIComponent\(id\)\+'\/sync/);
  assert.doesNotMatch(html, /\/blogs\/sync-all/);
  assert.doesNotMatch(html, /\/sync\/status/);
  assert.match(routes, /router\.post\([\s\S]*?\/blogs\/:blogId\/sync/);
  assert.match(routes, /router\.post\([\s\S]*?\/blogs\/:blogId\/analyze/);
  assert.match(routes, /router\.get\([\s\S]*?\/blogs\/:blogId\/share-feed/);
});

test('blog profile uses real Blogger API metadata and does not claim theme access', () => {
  assert.match(blogger, /export async function getBlog/);
  assert.match(blogger, /api\.blogs\.get\(\{ blogId, view: 'ADMIN' \}\)/);
  assert.match(routes, /router\.get\('\/blogs\/:blogId\/overview'/);
  assert.match(routes, /getBlog\(auth, owned\.rows\[0\]\.blogger_blog_id\)/);
});


test('article editing creates a proposal rather than publishing directly', () => {
  assert.match(html, /class="bi-btn edit-article"/);
  assert.match(html, /openArticleEditor/);
  assert.match(html, /\/posts\/'\+encodeURIComponent\(article\.id\)\+'\/proposals/);
  assert.match(html, /Salvando proposta e backup/);
  assert.match(html, /sandbox=""/);
  assert.match(routes, /router\.post\([\s\S]*?\/posts\/:postId\/proposals/);
  assert.match(routes, /INSERT INTO post_backups/);
  assert.doesNotMatch(html, /updatePost\(/);
});


test('page editing creates a backed-up proposal and requires separate approval', () => {
  assert.match(html, /class="bi-btn edit-page"/);
  assert.match(html, /openPageEditor/);
  assert.match(html, /\/pages\/'\+encodeURIComponent\(page\.blogger_page_id\)\+'\/proposals/);
  assert.match(html, /sandbox=""/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS page_backups/);
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/approve'/);
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/restore'/);
  assert.match(blogger, /export async function getPage/);
  assert.match(blogger, /export async function updatePage/);
});


test('page proposal review exposes explicit approval and guarded backup restore', () => {
  assert.match(html, /Revisar propostas de páginas/);
  assert.match(html, /Aprovar e publicar/);
  assert.match(html, /Restaurar backup/);
  assert.match(html, /confirm\('Aprovar esta proposta e publicar/);
  assert.match(routes, /status='applying'/);
  assert.match(routes, /status='restoring'/);
  assert.match(routes, /blogger_page_changed/);
});


test('page proposal migration allows guarded in-progress states and exposes comparison data', () => {
  assert.match(migration, /status IN \('pending','applying','applied','restoring','restored','rejected'\)/);
  assert.match(routes, /router\.get\('\/page-proposals\/:id'/);
  assert.match(routes, /previous_html,pb\.proposed_html/);
  assert.match(html, /Ver comparação/);
  assert.match(html, /pageOldPreview/);
  assert.match(html, /pageNewPreview/);
  assert.match(html, /sandbox=""/);
});


test('pending page proposals can be explicitly rejected without publishing', () => {
  assert.match(html, /Rejeitar proposta/);
  assert.ok(html.includes("api('/page-proposals/'+encodeURIComponent(btn.dataset.id)+'/reject'"));
  assert.match(routes, /router\.post\('\/page-proposals\/:id\/reject'/);
  assert.match(routes, /status='rejected'/);
});


test('page update sends only writable Blogger fields and preserves the current title', () => {
  assert.ok(blogger.includes('api.pages.update({ blogId, pageId, requestBody: { title: existing.data.title, content: html } })'));
  assert.ok(!blogger.includes('requestBody: { ...existing.data, content: html }'));
});


test('page proposal approval fails closed when either Blogger version timestamp is unavailable', () => {
  assert.ok(routes.includes('if (!Number.isFinite(baseUpdatedAt) || !Number.isFinite(liveUpdatedAt))'));
  assert.ok(routes.includes("error: 'blogger_page_version_unavailable'"));
  assert.ok(routes.includes('if (liveUpdatedAt !== baseUpdatedAt)'));
});

test('page backup restoration fails closed when the current Blogger version cannot be verified', () => {
  assert.ok(routes.includes('if (!Number.isFinite(appliedAt) || !Number.isFinite(liveUpdatedAt))'));
  assert.ok(routes.includes('if (liveUpdatedAt > appliedAt)'));
});

test('page proposal mutation routes require CSRF and enforce the signed-in owner', () => {
  for (const route of [
    "router.post('/pages/:pageId/proposals', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/reject', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/approve', currentUser, requireCsrf",
    "router.post('/page-proposals/:id/restore', currentUser, requireCsrf"
  ]) assert.ok(routes.includes(route), 'Missing protected route: ' + route);
  assert.ok(routes.includes('pb.user_id=$2 AND b.user_id=$2'));
});

test('proposal review exposes its state and source version for informed approval', () => {
  assert.ok(routes.includes('pb.status,pb.created_at,pb.base_updated_at,pb.applied_at,pb.restored_at'));
  assert.ok(html.includes('Versão-base:'));
  assert.ok(html.includes('Estado:'));
});

test('article proposals preserve the synchronized Blogger source version', () => {
  assert.match(migration, /base_updated_at TIMESTAMPTZ/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS base_updated_at TIMESTAMPTZ/);
  assert.match(routes, /content_html,\\s*updated_at\\s*FROM posts/);
  assert.match(routes, /base_updated_at\\s*\\)\\s*VALUES\\(\\$1,\\$2,\\$3,\\$4,\\$5,\\$6\\)/);
});

test('article proposal approval claims a pending state and fails closed on unavailable or changed versions', () => {
  assert.match(routes, /SET status='applying'[\\s\\S]*?status='pending'/);
  assert.match(routes, /new Date\\(row\\.base_updated_at\\)\\.getTime\\(\\)/);
  assert.match(routes, /new Date\\(live\\.updated \\|\\| ''\\)\\.getTime\\(\\)/);
  assert.match(routes, /blogger_post_version_unavailable/);
  assert.match(routes, /liveUpdatedAt !== baseUpdatedAt/);
  assert.match(routes, /status='applied'[\\s\\S]*?status='applying'/);
});

test('article backup restore refuses to overwrite a newer Blogger version', () => {
  assert.match(routes, /SET status='restoring'[\\s\\S]*?status='applied'/);
  assert.match(routes, /new Date\\(row\\.applied_at \\|\\| ''\\)\\.getTime\\(\\)/);
  assert.match(routes, /liveUpdatedAt > appliedAt/);
  assert.match(routes, /status='restored'[\\s\\S]*?status='restoring'/);
  assert.match(routes, /O artigo mudou no Blogger depois da aplicação/);
});

test('article proposal review is available in Settings with isolated side-by-side previews', () => {
  assert.match(html, /id="refreshArticleProposals"/);
  assert.match(html, /id="articleProposalList"/);
  assert.match(html, /function openArticleProposalReview/);
  assert.match(html, /articleOldPreview/);
  assert.match(html, /articleNewPreview/);
  assert.match(html, /articleOldHtml/);
  assert.match(html, /articleNewHtml/);
  assert.match(html, /Aprovar esta proposta e publicar o HTML no Blogger/);
  assert.match(html, /Restaurar o HTML original deste artigo no Blogger/);
  assert.match(html, /loadArticleProposals\(\)/);
});

test('article proposal detail endpoint is authenticated, owner-scoped, and no-store', () => {
  assert.match(routes, /router.get\('\/proposals\/:id', currentUser/);
  assert.match(routes, /pb.previous_html,pb.proposed_html,pb.status/);
  assert.match(routes, /pb.base_updated_at,pb.applied_at,pb.restored_at/);
  assert.match(routes, /pb.user_id=\$2 AND p.user_id=\$2/);
  assert.match(routes, /Cache-Control', 'no-store'/);
});
