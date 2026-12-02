import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';

const { handleReadOnlyEditorialFeed, syncMatchesCatalog } = await import('../src/editorial-mcp.js');

function response() {
  return {
    headers: {}, statusCode: 200, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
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

test('feed rejects missing and incorrect private keys', async () => {
  await withEnv({ EDITORIAL_FEED_TOKEN: 'correct-secret' }, async () => {
    for (const query of [{}, { key: 'wrong-secret' }]) {
      const res = response();
      await handleReadOnlyEditorialFeed({ method: 'GET', query }, res);
      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.body, { error: 'not_found' });
    }
  });
});

test('feed rejects write methods even with a valid key', async () => {
  await withEnv({ EDITORIAL_FEED_TOKEN: 'correct-secret' }, async () => {
    const res = response();
    await handleReadOnlyEditorialFeed({
      method: 'POST',
      query: { key: 'correct-secret' }
    }, res);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'GET');
  });
});

test('catalog gate requires every discovered blog to be synced successfully', () => {
  const blogs = Array.from({ length: 9 }, (_, index) => ({ id: index + 1 }));
  assert.equal(syncMatchesCatalog({
    discovered_blogs: 9, total_blogs: 9, successful_blogs: 9, failed_blogs: 0
  }, blogs), true);
  assert.equal(syncMatchesCatalog({
    discovered_blogs: 9, total_blogs: 9, successful_blogs: 8, failed_blogs: 1
  }, blogs), false);
  assert.equal(syncMatchesCatalog({
    discovered_blogs: 8, total_blogs: 8, successful_blogs: 8, failed_blogs: 0
  }, blogs), false);
  assert.equal(syncMatchesCatalog({
    discovered_blogs: 9, total_blogs: 8, successful_blogs: 8, failed_blogs: 0
  }, blogs), false);
});
