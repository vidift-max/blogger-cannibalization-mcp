import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
const indexHtml = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const logoutRoute = routes.slice(routes.indexOf("router.post('/auth/logout'"));

test('logout clears local cookies even when the server session is already expired', () => {
  assert.match(logoutRoute, /res\.clearCookie\('sid'/);
  assert.match(logoutRoute, /res\.clearCookie\('csrf'/);
  assert.doesNotMatch(logoutRoute.slice(0, logoutRoute.indexOf('async (req, res, next)')), /currentUser|requireCsrf/);
  assert.ok(logoutRoute.indexOf("res.clearCookie('sid'") < logoutRoute.indexOf('if (sid && csrf)'));
});

test('logout revokes the server session only with its matching CSRF token', () => {
  assert.match(logoutRoute, /SELECT user_id,csrf_hash FROM user_sessions WHERE id_hash=\$1/);
  assert.match(logoutRoute, /safeEqual\(sha256\(csrf\), session\.rows\[0\]\.csrf_hash\)/);
  assert.match(logoutRoute, /DELETE FROM user_sessions WHERE id_hash=\$1/);
});

test('logout screen provides compact progress and a retry message without an alert dialog', () => {
  assert.match(indexHtml, /id="logoutStatus"/);
  assert.match(indexHtml, /Encerrando sua sessão com segurança/);
  assert.match(indexHtml, /Sessão encerrada/);
  assert.match(indexHtml, /tente novamente/);
  const logoutHandler = indexHtml.slice(
    indexHtml.indexOf("document.querySelector('#logout').onclick"),
    indexHtml.indexOf('\n\n\ninit();')
  );
  assert.ok(logoutHandler.length > 0, 'logout handler should be present');
  assert.doesNotMatch(logoutHandler, /alert\(/);
});

test('session cookies are marked Secure when the request is HTTPS behind the trusted proxy', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(routes, /function sessionCookieOptions\(req\)/);
  assert.match(routes, /process\.env\.COOKIE_SECURE === 'true' \|\| req\.secure === true/);
  assert.match(routes, /\.\.\.sessionCookieOptions\(req\)/);
  assert.match(routes, /secure: sessionCookieOptions\(req\)\.secure/);
});
