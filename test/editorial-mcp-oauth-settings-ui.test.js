import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const routes = readFileSync(new URL('../src/editorial-mcp-oauth-routes.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../public/settings.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('../public/settings.js', import.meta.url), 'utf8');

test('OAuth consent offers only the currently selected owned Blogger and requires CSRF', () => {
  assert.match(routes, /<select id="blog_id" name="blog_id" required>/);
  assert.match(routes, /name="transaction"/);
  assert.match(routes, /id="csrfToken"/);
  assert.match(routes, /document\.cookie\.match/);
  assert.match(routes, /JOIN editorial_selected_blogs selected/);
  assert.match(routes, /selected\.blog_id=b\.id/);
  assert.match(routes, /WHERE b\.user_id=\$1 ORDER BY b\.name ASC/);
  assert.match(routes, /router\.post\('\/oauth\/authorize\/approve', authenticateUser, requireCsrf,/);
});

test('settings expose MCP opt-in and connection revocation without showing endpoint', () => {
  assert.match(settings, /id="mcpExternalEnabled"/);
  assert.doesNotMatch(settings, /id="mcpEndpoint"|Endereço MCP/);
  assert.match(settings, /id="mcpConnections"/);
  assert.match(script, /method: 'POST'/);
  assert.match(script, /oauth\/settings/);
  assert.match(script, /method: 'DELETE'/);
  assert.match(script, /oauth\/connections/);
  assert.doesNotMatch(script, /copyMcpEndpoint|mcpEndpoint/);
});

test('connection settings and revocation endpoints are session and CSRF protected', () => {
  assert.match(routes, /router\.post\('\/oauth\/settings', authenticateUser, requireCsrf,/);
  assert.match(routes, /router\.delete\('\/oauth\/connections\/:clientId', authenticateUser, requireCsrf,/);
  assert.match(routes, /WHERE user_id=\$1 AND client_id=\$2/);
  assert.match(routes, /FROM editorial_mcp_refresh_tokens WHERE user_id=\$1/);
  assert.match(routes, /active_refresh_tokens/);
  assert.match(script, /active_refresh_tokens/);
});
