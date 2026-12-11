import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('selected Blogger migration stores one owned blog per user', () => {
  const sql = read('../db/migrations/027_editorial_selected_blog.sql');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS editorial_selected_blogs/);
  assert.match(sql, /user_id BIGINT PRIMARY KEY/);
  assert.match(sql, /blog_id BIGINT NOT NULL/);
  assert.match(sql, /FOREIGN KEY \(blog_id, user_id\)\s+REFERENCES blogs\(id, user_id\)/);
  assert.match(sql, /ON DELETE CASCADE/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_unique_idx/);
});

test('selection endpoint requires session, CSRF and ownership, then revokes old-blog grants', () => {
  const routes = read('../src/routes.js');
  assert.match(routes, /router\.put\('\/blogs\/selected', currentUser, requireCsrf,/);
  assert.match(routes, /SELECT id FROM blogs WHERE id=\$1 AND user_id=\$2 LIMIT 1/);
  assert.match(routes, /INSERT INTO editorial_selected_blogs\(user_id,blog_id\)/);
  assert.match(routes, /UPDATE editorial_mcp_refresh_tokens[\s\S]*blog_id<>\$2/);
  assert.match(routes, /UPDATE editorial_mcp_access_tokens[\s\S]*blog_id<>\$2/);
  assert.match(routes, /selected_blog_schema_pending/);
});

test('MCP access validation requires current selected Blogger to equal grant Blogger', () => {
  const tokens = read('../src/editorial-mcp-oauth-tokens.js');
  assert.match(tokens, /JOIN editorial_selected_blogs selected/);
  assert.match(tokens, /selected\.user_id=a\.user_id AND selected\.blog_id=a\.blog_id/);
});

test('OAuth consent page preselects the saved Blogger for this account', () => {
  const routes = read('../src/editorial-mcp-oauth-routes.js');
  assert.match(routes, /SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$1 LIMIT 1/);
  assert.match(routes, /String\(blog\.id\) === selectedBlogId \? ' selected' : ''/);
  assert.match(routes, /A conexão será limitada ao Blogger atualmente selecionado/);
});

test('OAuth consent approval rejects a Blogger that is no longer selected', () => {
  const consent = read('../src/editorial-mcp-oauth-consent.js');
  assert.match(consent, /FROM editorial_selected_blogs selected/);
  assert.match(consent, /selected\.user_id=r\.user_id AND selected\.blog_id=\$4/);
});

test('disabling external AI access permanently revokes access and refresh tokens', () => {
  const routes = read('../src/editorial-mcp-oauth-routes.js');
  assert.match(routes, /if \(!req\.body\.enabled\)\s*\{[\s\S]*UPDATE editorial_mcp_refresh_tokens/);
  assert.match(routes, /if \(!req\.body\.enabled\)\s*\{[\s\S]*UPDATE editorial_mcp_access_tokens/);
});

test('editorial workspace restores and persists the account Blogger selection', () => {
  const script = read('../public/editorial-create.js');
  assert.match(script, /data\.selectedBlogId/);
  assert.match(script, /api\('\/blogs\/selected', \{ blogId: desiredBlogId \}, 'PUT'\)/);
  assert.match(script, /api\('\/blogs\/selected', \{ blogId: selectedBlogId \}, 'PUT'\)/);
  assert.match(script, /persistedSelectedBlogId/);
});

test('automatic feed monitoring is restricted to the one persisted selected Blogger', () => {
  const routes = read('../src/routes.js');
  const checks = routes.slice(routes.indexOf('async function runEnabledFeedChecks'), routes.indexOf('const bloggerSync'));
  assert.match(checks, /JOIN editorial_selected_blogs selected/);
  assert.match(checks, /selected\.user_id=b\.user_id AND selected\.blog_id=b\.id/);
  assert.match(checks, /b\.id=selected\.blog_id/);

  const refresh = routes.slice(routes.indexOf('export async function refreshBloggerCatalog'), routes.indexOf('/*', routes.indexOf('export async function refreshBloggerCatalog')));
  assert.match(refresh, /FROM editorial_selected_blogs s[\s\S]*JOIN blogs b ON b\.id=s\.blog_id AND b\.user_id=s\.user_id/);
  assert.match(refresh, /selected_blog_required/);
  assert.match(refresh, /selected_blog_schema_pending/);
  assert.match(refresh, /error\?\.code === '42P01'/);
  assert.match(refresh, /selected_blog_mismatch/);
  assert.match(refresh, /String\(bloggerBlogId\) !== String\(selectedBlog\.blogger_blog_id\)/);
  assert.match(refresh, /bloggerSync\.syncBlog\(userId, selectedBlog\.blogger_blog_id\)/);
  assert.doesNotMatch(refresh, /syncAllBlogs/);
});

test('manual single-blog and sync-all endpoints both honor the saved Blogger selection', () => {
  const routes = read('../src/routes.js');
  const singleStart = routes.indexOf("'/blogs/:blogId/sync'");
  const allStart = routes.indexOf("'/blogs/sync-all'");
  const statusStart = routes.indexOf("router.get('/sync/status'");
  const single = routes.slice(singleStart, allStart);
  const all = routes.slice(allStart, statusStart);
  assert.match(single, /refreshBloggerCatalog\(req\.user\.id, owned\.rows\[0\]\.blogger_blog_id\)/);
  assert.match(single, /status\(409\)/);
  assert.match(all, /refreshBloggerCatalog\(req\.user\.id\)/);
  assert.match(all, /status\(409\)/);
  assert.doesNotMatch(single + all, /bloggerSync\.syncAllBlogs/);
});

test('feed monitoring status and toggle endpoints reject a Blogger that is not selected', () => {
  const routes = read('../src/routes.js');
  const statusStart = routes.indexOf("router.get('/blogs/:blogId/feed-monitor'");
  const toggleStart = routes.indexOf("router.post('/blogs/:blogId/feed-monitor'");
  const shareStart = routes.indexOf("'/blogs/:blogId/share-feed'");
  const status = routes.slice(statusStart, toggleStart);
  const toggle = routes.slice(toggleStart, shareStart);
  assert.match(status, /JOIN editorial_selected_blogs selected/);
  assert.match(status, /blog_not_selected/);
  assert.match(toggle, /JOIN editorial_selected_blogs selected/);
  assert.match(toggle, /blog_not_selected/);
  assert.match(status, /selected_blog_schema_pending/);
  assert.match(toggle, /selected_blog_schema_pending/);
});
