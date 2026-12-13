import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('scheduled editorial sync uses its dedicated bearer secret, not legacy global MCP identity', () => {
  const index = read('../src/index.js');
  const start = index.indexOf("app.post('/internal/editorial-sync'");
  const end = index.indexOf("app.post('/internal/oauth-diagnostics'", start);
  const route = index.slice(start, end);
  assert.match(route, /process\.env\.EDITORIAL_SYNC_TOKEN/);
  assert.match(route, /safeEqual\(sha256\(match\[1\]\), sha256\(expectedToken\)\)/);
  assert.doesNotMatch(route, /authorizeEditorialMcpRequest|editorialMcpUserId/);
});

test('scheduled sync selects only accounts with a selected Blogger and enabled monitoring', () => {
  const index = read('../src/index.js');
  const start = index.indexOf("app.post('/internal/editorial-sync'");
  const end = index.indexOf("app.post('/internal/oauth-diagnostics'", start);
  const route = index.slice(start, end);
  assert.match(route, /FROM editorial_selected_blogs s/);
  assert.match(route, /JOIN blogs b ON b\.id=s\.blog_id AND b\.user_id=s\.user_id/);
  assert.match(route, /JOIN oauth_tokens ot ON ot\.user_id=b\.user_id/);
  assert.match(route, /setting\.event_type='feed_monitoring_enabled'/);
  assert.match(route, /b\.blogger_blog_id AS selected_blogger_blog_id/);
  assert.match(route, /refreshBloggerCatalog\(String\(row\.user_id\), String\(row\.selected_blogger_blog_id\)\)/);
  assert.match(route, /selected_blog_schema_pending/);
});

test('scheduled sync is bounded to five tenants and rotates fairly after each attempt', () => {
  const index = read('../src/index.js');
  const start = index.indexOf("app.post('/internal/editorial-sync'");
  const end = index.indexOf("app.post('/internal/oauth-diagnostics'", start);
  const route = index.slice(start, end);
  assert.match(route, /LIMIT 5/);
  assert.match(route, /attempts\.last_attempt_at ASC NULLS FIRST/);
  assert.match(route, /scheduled_editorial_sync_attempted/);
  assert.match(route, /eligible_accounts_processed: eligible\.rowCount/);
  assert.match(route, /max_accounts_per_run: 5/);
});
