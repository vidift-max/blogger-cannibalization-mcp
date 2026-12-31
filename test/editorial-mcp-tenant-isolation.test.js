import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditorialMcpBearerAuth } from '../src/editorial-mcp-oauth-resource-auth.js';

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; }
  };
}

test('MCP bearer middleware derives tenant and Blogger identity only from the validated OAuth grant', async () => {
  let validated;
  let nextCalled = false;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://platform.example/mcp',
    validateAccessToken: async input => {
      validated = input;
      return {
        userId: '17',
        blogId: '203',
        clientId: 'claude-client',
        resource: 'https://platform.example/mcp',
        scopes: ['editorial:catalog:read']
      };
    }
  });
  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    query: { user_id: '999', blog_id: '999', client_id: 'attacker-client' },
    get(name) { return this.headers[name.toLowerCase()]; }
  };
  const res = response();
  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.deepEqual(validated, {
    token: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    resource: 'https://platform.example/mcp',
    requiredScopes: []
  });
  assert.deepEqual(req.editorialMcpAuth, {
    userId: '17',
    blogId: '203',
    clientId: 'claude-client',
    scopes: ['editorial:catalog:read'],
    resource: 'https://platform.example/mcp'
  });
  assert.equal(Object.isFrozen(req.editorialMcpAuth), true);
  assert.equal(Object.isFrozen(req.editorialMcpAuth.scopes), true);
  assert.equal(req.editorialMcpAuth.blogId, '203');
  assert.equal(req.editorialMcpAuth.userId, '17');
});

test('MCP bearer middleware rejects grants without an allowed read scope', async () => {
  let nextCalled = false;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://platform.example/mcp',
    validateAccessToken: async () => ({
      userId: '17',
      blogId: '203',
      clientId: 'claude-client',
      resource: 'https://platform.example/mcp',
      scopes: ['editorial:monetization:submit']
    })
  });
  const req = {
    headers: { authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    get(name) { return this.headers[name.toLowerCase()]; }
  };
  const res = response();
  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { error: 'invalid_token' });
  assert.match(res.headers['WWW-Authenticate'], /invalid_token/);
});

test('MCP bearer middleware fails closed when token validation returns no owned Blogger', async () => {
  let nextCalled = false;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://platform.example/mcp',
    validateAccessToken: async () => ({
      userId: '17',
      blogId: null,
      clientId: 'claude-client',
      resource: 'https://platform.example/mcp',
      scopes: ['editorial:catalog:read']
    })
  });
  const req = {
    headers: { authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    get(name) { return this.headers[name.toLowerCase()]; }
  };
  const res = response();
  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { error: 'invalid_token' });
});

test('MCP bearer middleware accepts the dedicated read-only monetization scope', async () => {
  let nextCalled = false;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://platform.example/mcp',
    validateAccessToken: async () => ({
      userId: '17',
      blogId: '203',
      clientId: 'claude-client',
      resource: 'https://platform.example/mcp',
      scopes: ['editorial:monetization:read']
    })
  });
  const req = {
    headers: { authorization: 'Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
    get(name) { return this.headers[name.toLowerCase()]; }
  };
  const res = response();
  await middleware(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.deepEqual(req.editorialMcpAuth.scopes, ['editorial:monetization:read']);
});
