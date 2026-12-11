import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';

const { handleEditorialMcp, syncMatchesCatalog } = await import('../src/editorial-mcp.js');

test('MCP editorial catalog gate supports all blogs or one explicitly selected Blogger', () => {
  const blogs = Array.from({ length: 9 }, (_, index) => ({ id: index + 1 }));
  const completeSync = { discovered_blogs: 9, total_blogs: 9, successful_blogs: 9, failed_blogs: 0 };
  assert.equal(syncMatchesCatalog(completeSync, blogs), true);
  assert.equal(syncMatchesCatalog(completeSync, blogs.slice(0, 8)), false);
  assert.equal(syncMatchesCatalog({ ...completeSync, successful_blogs: 8, failed_blogs: 1 }, blogs), false);
  const selected = [{ id: 12 }];
  const selectedSync = { total_blogs: 1, successful_blogs: 1, failed_blogs: 0, results: [{ status: 'success' }] };
  assert.equal(syncMatchesCatalog(selectedSync, selected, '12'), true);
  assert.equal(syncMatchesCatalog(selectedSync, selected, '13'), false);
  assert.equal(syncMatchesCatalog(selectedSync, blogs, '12'), false);
});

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

test('MCP endpoint remains disabled even when legacy global credentials are configured', async () => {
  await withEnv({
    MCP_EDITORIAL_TOKEN: 'secret',
    MCP_EDITORIAL_USER_ID: '42',
    MCP_EDITORIAL_ALLOWED_ORIGINS: undefined
  }, async () => {
    for (const headers of [{}, { authorization: 'Bearer invalid' }]) {
      const res = response();
      await handleEditorialMcp({ method: 'POST', headers, body: {} }, res);
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, { error: 'editorial_mcp_not_configured' });
    }
  });
});
