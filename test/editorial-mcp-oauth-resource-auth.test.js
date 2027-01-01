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

test('advertises protected-resource metadata for missing and malformed bearer tokens', async () => {
  let calls = 0;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://example.test/mcp',
    validateAccessToken: async () => { calls += 1; return null; }
  });
  const expected = 'Bearer resource_metadata="https://example.test/.well-known/oauth-protected-resource/mcp"';
  for (const authorization of [undefined, 'Basic abc', 'Bearer short', 'Bearer abc extra']) {
    const res = response();
    await middleware({ headers: { authorization } }, res, () => assert.fail('next must not run'));
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers['WWW-Authenticate'], expected);
  }
  assert.equal(calls, 0);
});

test('advertises metadata and invalid_token for grants that fail validation', async () => {
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://example.test/mcp',
    validateAccessToken: async () => ({
      userId: '7', blogId: '41', clientId: 'x',
      scopes: ['other:write'], resource: 'https://example.test/mcp'
    })
  });
  const res = response();
  await middleware({ headers: { authorization: 'Bearer ' + 'B'.repeat(43) } }, res, () => assert.fail('next must not run'));
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'invalid_token');
  assert.equal(res.headers['WWW-Authenticate'], 'Bearer error="invalid_token", resource_metadata="https://example.test/.well-known/oauth-protected-resource/mcp"');
});

test('accepts the dedicated external AI research and monetization scopes', async () => {
  for (const scope of [
    'platform:external-ai-research:read',
    'platform:external-ai-research:submit',
    'platform:external-ai-research:admin',
    'editorial:monetization:read',
    'editorial:monetization:submit'
  ]) {
    const middleware=createEditorialMcpBearerAuth({
      resourceUrl:'https://example.test/mcp',
      validateAccessToken:async args=>({userId:'7',blogId:'41',clientId:'client',scopes:[scope],resource:args.resource})
    });
    const res=response();
    let next=false;
    await middleware({headers:{authorization:'Bearer '+'C'.repeat(43)}},res,()=>{next=true;});
    assert.equal(next,true,scope);
    assert.deepEqual(res.statusCode,200);
  }
});

test('binds immutable user and one Blogger exclusively from the validated OAuth grant', async () => {
  let received;
  const middleware = createEditorialMcpBearerAuth({
    resourceUrl: 'https://example.test/mcp',
    validateAccessToken: async args => {
      received = args;
      return {
        userId: '7', blogId: '41', clientId: 'client-uuid',
        scopes: ['editorial:catalog:read'], resource: args.resource
      };
    }
  });
  const req = {
    headers: { authorization: 'Bearer ' + 'A'.repeat(43) },
    body: { user_id: '999', blog_id: '888', client_id: 'spoofed' },
    query: { blog_id: '777' }
  };
  const res = response();
  let continued = false;
  await middleware(req, res, () => { continued = true; });
  assert.equal(continued, true);
  assert.deepEqual(received, {
    token: 'A'.repeat(43), resource: 'https://example.test/mcp', requiredScopes: []
  });
  assert.deepEqual(req.editorialMcpAuth, {
    userId: '7', blogId: '41', clientId: 'client-uuid',
    scopes: ['editorial:catalog:read'], resource: 'https://example.test/mcp'
  });
  assert.equal(Object.isFrozen(req.editorialMcpAuth), true);
  assert.equal(Object.getOwnPropertyDescriptor(req, 'editorialMcpAuth').writable, false);
});

test('rejects grants without an allowed scope or exact resource', async () => {
  for (const grant of [
    { userId: '7', blogId: '41', clientId: 'x', scopes: ['other:write'], resource: 'https://example.test/mcp' },
    { userId: '7', blogId: '41', clientId: 'x', scopes: ['editorial:catalog:read'], resource: 'https://other.test/mcp' },
    { userId: '7', blogId: '', clientId: 'x', scopes: ['editorial:catalog:read'], resource: 'https://example.test/mcp' }
  ]) {
    const middleware = createEditorialMcpBearerAuth({
      resourceUrl: 'https://example.test/mcp',
      validateAccessToken: async () => grant
    });
    const res = response();
    await middleware({ headers: { authorization: 'Bearer ' + 'B'.repeat(43) } }, res, () => assert.fail('next must not run'));
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error, 'invalid_token');
  }
});
