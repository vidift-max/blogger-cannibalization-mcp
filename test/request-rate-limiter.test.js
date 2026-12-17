import test from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { createPostgresRateLimiter } from '../src/request-rate-limiter.js';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../db/migrations/040_distributed_request_rate_limits.sql', import.meta.url), 'utf8');
const indexSource = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
const exportSource = await readFile(new URL('../src/data-export.js', import.meta.url), 'utf8');
const oauthRoutesSource = await readFile(new URL('../src/editorial-mcp-oauth-routes.js', import.meta.url), 'utf8');
const testHashIdentity = value => createHash('sha256').update(String(value)).digest('hex');

function makeResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

function makeSharedPool() {
  const counters = new Map();
  const calls = [];
  return {
    counters,
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith('INSERT INTO request_rate_limit_buckets')) {
        const key = [params[0], params[1], 'same-minute-window'].join(':');
        const count = (counters.get(key) || 0) + 1;
        counters.set(key, count);
        return { rowCount: 1, rows: [{ request_count: count, window_start: new Date() }] };
      }
      if (sql.startsWith('DELETE FROM request_rate_limit_buckets')) return { rowCount: 0, rows: [] };
      throw new Error('unexpected_query');
    }
  };
}

async function invoke(middleware, identity, path = '/') {
  const req = { ip: identity, path };
  const res = makeResponse();
  let continued = false;
  await middleware(req, res, () => { continued = true; });
  return { req, res, continued };
}

test('separate middleware instances share one atomic rate counter through the database', async () => {
  const pool = makeSharedPool();
  const firstInstance = createPostgresRateLimiter({
    pool, scope: 'mcp:ip', limit: 2, identity: req => req.ip,
    errorCode: 'mcp_rate_limit_exceeded', hashIdentity: testHashIdentity
  });
  const secondInstance = createPostgresRateLimiter({
    pool, scope: 'mcp:ip', limit: 2, identity: req => req.ip,
    errorCode: 'mcp_rate_limit_exceeded', hashIdentity: testHashIdentity
  });

  assert.equal((await invoke(firstInstance, '203.0.113.10')).continued, true);
  assert.equal((await invoke(secondInstance, '203.0.113.10')).continued, true);
  const blocked = await invoke(firstInstance, '203.0.113.10');
  assert.equal(blocked.continued, false);
  assert.equal(blocked.res.statusCode, 429);
  assert.equal(blocked.res.body.error, 'mcp_rate_limit_exceeded');
  assert.equal(blocked.res.headers['Retry-After'] > 0, true);
});

test('stores a one-way identity digest rather than the raw user or IP identifier', async () => {
  const pool = makeSharedPool();
  const middleware = createPostgresRateLimiter({
    pool, scope: 'mcp:user', limit: 10, identity: req => req.ip, hashIdentity: testHashIdentity
  });
  await invoke(middleware, 'private-user-identifier');
  assert.equal(pool.calls.length, 1);
  assert.equal(pool.calls[0].params[0], 'mcp:user');
  assert.match(pool.calls[0].params[1], /^[a-f0-9]{64}$/);
  assert.notEqual(pool.calls[0].params[1], 'private-user-identifier');
});

test('skips explicitly excluded health checks without querying the database', async () => {
  const pool = makeSharedPool();
  const middleware = createPostgresRateLimiter({
    pool, scope: 'mcp:ip', limit: 60, identity: req => req.ip,
    skip: req => req.path === '/health', hashIdentity: testHashIdentity
  });
  const result = await invoke(middleware, '127.0.0.1', '/health');
  assert.equal(result.continued, true);
  assert.equal(pool.calls.length, 0);
});

test('fails closed with 503 when the shared database limiter is unavailable', async () => {
  const middleware = createPostgresRateLimiter({
    pool: { query: async () => { throw new Error('database_offline'); } },
    scope: 'oauth:ip', limit: 30, identity: req => req.ip, hashIdentity: testHashIdentity
  });
  const result = await invoke(middleware, '203.0.113.11');
  assert.equal(result.continued, false);
  assert.equal(result.res.statusCode, 503);
  assert.equal(result.res.body.error, 'rate_limit_store_unavailable');
});

test('rejects missing identity instead of silently bypassing a protected limit', async () => {
  const pool = makeSharedPool();
  const middleware = createPostgresRateLimiter({
    pool, scope: 'mcp:grant', limit: 60, identity: () => null, hashIdentity: testHashIdentity
  });
  const result = await invoke(middleware, '203.0.113.12');
  assert.equal(result.continued, false);
  assert.equal(result.res.statusCode, 401);
  assert.equal(result.res.body.error, 'rate_limit_identity_missing');
  assert.equal(pool.calls.length, 0);
});

test('validates configuration and keeps the fixed shared window explicit', () => {
  assert.throws(() => createPostgresRateLimiter({ scope: 'MCP', limit: 60, identity: () => 'x', pool: makeSharedPool() }), /rate_limit_scope_invalid/);
  assert.throws(() => createPostgresRateLimiter({ scope: 'mcp', limit: 60, identity: () => 'x', pool: makeSharedPool(), windowSeconds: 30 }), /rate_limit_window_must_be_60_seconds/);
});

test('migration provides a shared atomic minute bucket keyed by hashed identity', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS request_rate_limit_buckets/);
  assert.match(migration, /PRIMARY KEY \(scope,subject_hash,window_start\)/);
  assert.match(migration, /subject_hash CHAR\(64\)/);
  assert.match(migration, /request_count INTEGER NOT NULL CHECK \(request_count > 0\)/);
});

test('MCP enforces shared IP, user, client and grant quotas after grant authentication', () => {
  assert.match(indexSource, /scope: 'mcp:ip'/);
  assert.ok(indexSource.includes("req.originalUrl?.split('?')[0] === '/mcp/health'"));
  assert.match(indexSource, /scope: 'mcp:user', limit: 120/);
  assert.match(indexSource, /scope: 'mcp:client', limit: 300/);
  assert.match(indexSource, /scope: 'mcp:grant', limit: 60/);
  assert.match(indexSource, /app\.post\('\/mcp', editorialMcpBearerAuth, editorialMcpUserRateLimit/);
  assert.match(indexSource, /editorialMcpClientRateLimit, editorialMcpGrantRateLimit, handleOAuthEditorialMcp/);
});

test('OAuth has a shared IP quota and operational buckets are excluded from user exports', () => {
  assert.match(indexSource, /scope: 'oauth:ip', limit: 30/);
  assert.match(indexSource, /rateLimitPool: pool/);
  assert.match(oauthRoutesSource, /scope: 'oauth:user', limit: 60/);
  assert.match(oauthRoutesSource, /scope: 'oauth:client', limit: 120/);
  assert.match(oauthRoutesSource, /router\.post\('\/oauth\/token', oauthClientRateLimit/);
  assert.match(oauthRoutesSource, /router\.get\('\/oauth\/settings', authenticateUser, oauthUserRateLimit/);
  assert.match(exportSource, /'request_rate_limit_buckets'/);
});

test('default identity hashing is keyed with TOKEN_ENCRYPTION_KEY', async () => {
  const previous = process.env.TOKEN_ENCRYPTION_KEY;
  const keyHex = 'a'.repeat(64);
  process.env.TOKEN_ENCRYPTION_KEY = keyHex;
  try {
    const pool = makeSharedPool();
    const middleware = createPostgresRateLimiter({
      pool, scope: 'mcp:user', limit: 10, identity: req => req.ip
    });
    await invoke(middleware, 'sensitive-account-identifier');
    const expected = createHmac('sha256', Buffer.from(keyHex, 'hex'))
      .update('sensitive-account-identifier').digest('hex');
    assert.equal(pool.calls[0].params[1], expected);
  } finally {
    if (previous === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = previous;
  }
});
