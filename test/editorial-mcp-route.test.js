import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';

const { handleEditorialMcp } = await import('../src/editorial-mcp.js');

function response() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    on() {}
  };
}

async function withEnv(values, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { await fn(); }
  finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('MCP endpoint rejects non-POST requests', async () => {
  const res = response();
  await handleEditorialMcp({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'POST');
});

test('MCP endpoint remains disabled without token and user scope', async () => {
  await withEnv({
    MCP_EDITORIAL_TOKEN: undefined,
    MCP_EDITORIAL_USER_ID: undefined
  }, async () => {
    const res = response();
    await handleEditorialMcp({ method: 'POST', headers: {}, body: {} }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: 'editorial_mcp_not_configured' });
  });
});

test('MCP endpoint rejects untrusted origins before bearer auth', async () => {
  await withEnv({
    MCP_EDITORIAL_TOKEN: 'secret',
    MCP_EDITORIAL_USER_ID: '42',
    MCP_EDITORIAL_ALLOWED_ORIGINS: 'https://allowed.example'
  }, async () => {
    const res = response();
    await handleEditorialMcp({
      method: 'POST',
      headers: { origin: 'https://untrusted.example' },
      body: {}
    }, res);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.body, { error: 'origin_not_allowed' });
  });
});

test('MCP endpoint rejects missing and invalid bearer tokens', async () => {
  await withEnv({
    MCP_EDITORIAL_TOKEN: 'secret',
    MCP_EDITORIAL_USER_ID: '42',
    MCP_EDITORIAL_ALLOWED_ORIGINS: undefined
  }, async () => {
    for (const headers of [{}, { authorization: 'Bearer invalid' }]) {
      const res = response();
      await handleEditorialMcp({ method: 'POST', headers, body: {} }, res);
      assert.equal(res.statusCode, 401);
      assert.equal(res.headers['WWW-Authenticate'], 'Bearer');
    }
  });
});
