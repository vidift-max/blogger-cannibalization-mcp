import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';

const { handleEditorialMcp, syncMatchesCatalog } = await import('../src/editorial-mcp.js');

test('MCP editorial catalog gate matches the authenticated account blog count', () => {
  const blogs = Array.from({ length: 9 }, (_, index) => ({ id: index + 1 }));
  const completeSync = { discovered_blogs: 9, total_blogs: 9, successful_blogs: 9, failed_blogs: 0 };
  assert.equal(syncMatchesCatalog(completeSync, blogs), true);
  assert.equal(syncMatchesCatalog(completeSync, blogs.slice(0, 8)), false);
  assert.equal(syncMatchesCatalog({ ...completeSync, successful_blogs: 8, failed_blogs: 1 }, blogs), false);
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

test('MCP endpoint rejects requests without a bearer credential', async () => {
  await withEnv({
    MCP_EDITORIAL_TOKEN: undefined,
    MCP_EDITORIAL_USER_ID: undefined
  }, async () => {
    const res = response();
    await handleEditorialMcp({ method: 'POST', headers: {}, body: {} }, res);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { error: 'unauthorized' });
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
      await handleEditorialMcp({ method: 'POST', headers, body: {} }, res, async () => ({ rowCount: 0, rows: [] }));
      assert.equal(res.statusCode, 401);
      assert.equal(res.headers['WWW-Authenticate'], 'Bearer');
    }
  });
});

test('MCP editorial catalog gate supports different customer blog counts', () => {
  for (const count of [1, 2, 4, 9, 12]) {
    const blogs = Array.from({ length: count }, (_, index) => ({ id: index + 1 }));
    const sync = { discovered_blogs: count, total_blogs: count, successful_blogs: count, failed_blogs: 0 };
    assert.equal(syncMatchesCatalog(sync, blogs), true);
  }
  const twoBlogs = [{ id: 1 }, { id: 2 }];
  assert.equal(syncMatchesCatalog({ discovered_blogs: 9, total_blogs: 9, successful_blogs: 9, failed_blogs: 0 }, twoBlogs), false);
});
