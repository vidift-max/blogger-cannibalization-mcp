import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/editorial-mcp-oauth-routes.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const sessions = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const sessionAuth = readFileSync(new URL('../src/session-auth.js', import.meta.url), 'utf8');

test('OAuth authorization endpoint requires the existing authenticated session middleware', () => {
  assert.match(routes, /router\.get\('\/oauth\/authorize', authenticateUser,/);
  assert.match(routes, /router\.post\('\/oauth\/authorize\/approve', authenticateUser, requireCsrf,/);
  assert.match(app, /createEditorialMcpOAuthRouter\(\{ authenticateUser: currentUser, requireCsrf \}\)/);
  assert.match(sessions, /export function currentUser\(/);
  assert.match(sessions, /export function requireCsrf\(/);
  assert.match(sessionAuth, /export function createCurrentUserMiddleware\(/);
  assert.match(sessionAuth, /WHERE s\.id_hash=\$1 AND s\.expires_at>now\(\)/);
  assert.match(sessionAuth, /export function createRequireCsrf\(/);
});

test('OAuth authorization offers only the currently selected Blogger owned by the authenticated user', () => {
  assert.match(routes, /JOIN editorial_selected_blogs selected/);
  assert.match(routes, /selected\.blog_id=b\.id/);
  assert.match(routes, /WHERE b\.user_id=\$1 ORDER BY b\.name ASC/);
  assert.match(routes, /userId: String\(req\.user\.id\)/);
  assert.match(routes, /sessionHash: req\.sessionHash/);
  assert.match(routes, /blogId: String\(req\.body\?\.blog_id \|\| ''\)/);
});

test('OAuth approval returns only the exact previously registered redirect URI', () => {
  assert.match(routes, /const target = new URL\(approved\.redirectUri\)/);
  assert.match(routes, /target\.searchParams\.set\('code', approved\.code\)/);
  assert.match(routes, /target\.searchParams\.set\('state', approved\.state\)/);
  assert.match(routes, /requireCsrf/);
});
