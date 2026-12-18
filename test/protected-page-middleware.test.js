import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectedPageMiddleware } from '../src/protected-page-middleware.js';

function response() {
  return {
    headers: {}, cookies: [], statusCode: 200, redirected: null, body: null,
    setHeader(name, value) { this.headers[name] = value; return this; },
    clearCookie(name, options) { this.cookies.push({ name, options }); return this; },
    redirect(code, path) { this.statusCode = code; this.redirected = path; return this; },
    status(code) { this.statusCode = code; return this; },
    type(value) { this.contentType = value; return this; },
    send(value) { this.body = value; return this; }
  };
}

const hash = value => 'hash:' + value;

test('public entry remains accessible while internal HTML requires a valid server session', async () => {
  let calls = 0;
  const middleware = createProtectedPageMiddleware({ query: async () => { calls++; return { rowCount: 1 }; }, sha256: hash });
  const next = () => { calls += 100; };
  const publicRes = response();
  await middleware({ method: 'GET', path: '/', cookies: {} }, publicRes, next);
  assert.equal(publicRes.redirected, null);
  assert.equal(calls, 100);

  const internalRes = response();
  await middleware({ method: 'GET', path: '/theme.html', cookies: { sid: 's'.repeat(48) } }, internalRes, next);
  assert.equal(internalRes.redirected, null);
  assert.equal(internalRes.headers['Cache-Control'], 'no-store, private');
  assert.equal(internalRes.headers['X-Robots-Tag'], 'noindex, nofollow, noarchive');
  assert.equal(calls, 201);
});

test('missing or expired sessions redirect internal HTML to the public entry and clear cookies', async () => {
  const middleware = createProtectedPageMiddleware({ query: async () => ({ rowCount: 0 }), sha256: hash });
  const missing = response();
  await middleware({ method: 'GET', path: '/settings.html', cookies: {} }, missing, () => assert.fail('must not continue'));
  assert.equal(missing.redirected, '/');
  assert.equal(missing.statusCode, 303);
  const expired = response();
  await middleware({ method: 'GET', path: '/settings.html', cookies: { sid: 's'.repeat(48) } }, expired, () => assert.fail('must not continue'));
  assert.equal(expired.redirected, '/');
  assert.deepEqual(expired.cookies.map(item => item.name), ['sid', 'csrf']);
});

test('session database failures fail closed instead of serving the requested page', async () => {
  const middleware = createProtectedPageMiddleware({ query: async () => { throw new Error('database unavailable'); }, sha256: hash });
  const res = response();
  await middleware({ method: 'GET', path: '/corrections-center.html', cookies: { sid: 's'.repeat(48) } }, res, () => assert.fail('must not continue'));
  assert.equal(res.statusCode, 503);
  assert.match(res.body, /validar sua sessão/);
});

test('non-HTML assets and non-GET methods are not treated as page navigation', async () => {
  const middleware = createProtectedPageMiddleware({ query: async () => assert.fail('no session lookup expected'), sha256: hash });
  for (const req of [
    { method: 'GET', path: '/blogger-shell.js', cookies: {} },
    { method: 'POST', path: '/theme.html', cookies: {} },
    { method: 'GET', path: '/oauth/google/callback', cookies: {} }
  ]) {
    let continued = false;
    await middleware(req, response(), () => { continued = true; });
    assert.equal(continued, true);
  }
});
