import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('incremental Blogger write consent is authenticated, CSRF-protected and session-bound', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("router.post('/integrations/google/blogger/write/authorize'");
  const end = routes.indexOf("router.get('/auth/google'", start);
  assert.ok(start >= 0 && end > start);
  const block = routes.slice(start, end);
  assert.ok(block.includes('currentUser, requireCsrf'));
  assert.ok(block.includes('req.sessionHash'));
  assert.ok(block.includes('include_granted_scopes: true'));
  assert.ok(block.includes('scope: [BLOGGER_SCOPE]'));
  assert.ok(block.includes('hasBloggerWriteScope(scopes)'));
  assert.ok(block.includes("to_regclass('public.oauth_pending_states')"));
  assert.ok(block.includes('oauth_pending_states'));
  const initialStart = routes.indexOf("router.get('/auth/google'");
  const initialEnd = routes.indexOf("router.get('/oauth/google/callback'", initialStart);
  const initialFlow = routes.slice(initialStart, initialEnd);
  assert.ok(initialFlow.includes('include_granted_scopes: true'));
  assert.ok(initialFlow.includes('BLOGGER_READONLY_SCOPE'));
});

test('Blogger write callback consumes one-time state and preserves the current session and prior refresh token', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf('async function handleBloggerWriteOAuthCallback');
  const end = routes.indexOf('async function handleAnalyticsOAuthCallback', start);
  assert.ok(start >= 0 && end > start);
  const block = routes.slice(start, end);
  assert.ok(block.includes('verifyBloggerWriteOAuthState'));
  assert.ok(block.includes("sha256(req.query.state)"));
  assert.ok(block.includes('consumed_at IS NULL'));
  assert.ok(block.includes('state.sessionHash'));
  assert.ok(block.includes('session.rows[0].google_sub'));
  assert.ok(block.includes('tokens.refresh_token'));
  assert.ok(block.includes('prior.rows[0].encrypted_refresh_token'));
  assert.ok(block.includes('mergeOAuthScopes(prior.rows[0].scopes, granted)'));
  assert.ok(!block.includes('res.cookie'));
  assert.ok(!block.includes('INSERT INTO user_sessions'));
});

test('pending OAuth states are purpose-limited, expiring and tenant-bound', async () => {
  const migration = await read('../db/migrations/036_blogger_oauth_pending_states.sql');
  assert.ok(migration.includes('REFERENCES app_users(id)'));
  assert.ok(migration.includes('state_hash CHAR(64) PRIMARY KEY'));
  assert.ok(migration.includes('session_hash CHAR(64) NOT NULL'));
  assert.ok(migration.includes("purpose IN ('blogger_write')"));
  assert.ok(migration.includes('expires_at TIMESTAMPTZ NOT NULL'));
  assert.ok(migration.includes('consumed_at TIMESTAMPTZ'));
});

test('settings exposes a separate explicit Blogger write-consent action', async () => {
  const html = await read('../public/settings.html');
  const js = await read('../public/settings.js');
  assert.ok(html.includes('id="bloggerWriteAuthorization"'));
  assert.ok(html.includes('id="authorizeBloggerWrite"'));
  assert.ok(html.includes('A conexão inicial usa somente leitura'));
  assert.ok(js.includes("'/api/integrations/google/blogger/write/authorize'"));
  assert.ok(js.includes("method: 'POST'"));
  assert.ok(js.includes("'x-csrf-token': csrf"));
  assert.ok(js.includes('bloggerWrite=connected') || js.includes("get('bloggerWrite')"));
});

test('Blogger read operations accept read-only scope while every remote write path requires broad write scope', async () => {
  const routes = await read('../src/routes.js');
  const pages = await read('../src/page-proposals.js');
  const processor = await read('../src/auto-apply-processor.js');
  assert.ok(routes.includes('hasBloggerReadScope(scopes)'));
  assert.ok(routes.includes('bloggerGrantedScopes.includes(BLOGGER_SCOPE)'));
  assert.ok(pages.includes("grantedScopes.includes('https://www.googleapis.com/auth/blogger')"));
  assert.ok(processor.includes("grantedScopes.includes('https://www.googleapis.com/auth/blogger')"));
  assert.ok(routes.includes('blogger_write_scope_required'));
  assert.ok(pages.includes('blogger_write_scope_required'));
  assert.ok(processor.includes('blogger_write_scope_required'));
});
