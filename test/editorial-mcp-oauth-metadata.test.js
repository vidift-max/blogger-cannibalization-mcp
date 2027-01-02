import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEditorialMcpMetadata } from '../src/editorial-mcp-oauth-metadata.js';
import { readFile } from 'node:fs/promises';

test('builds OAuth 2.1 and protected resource discovery for the exact MCP URL', () => {
  const data=buildEditorialMcpMetadata('https://example.test/mcp');
  assert.equal(data.authorizationServer.issuer,'https://example.test');
  assert.equal(data.authorizationServer.authorization_endpoint,'https://example.test/oauth/authorize');
  assert.equal(data.authorizationServer.token_endpoint,'https://example.test/oauth/token');
  assert.deepEqual(data.authorizationServer.code_challenge_methods_supported,['S256']);
  assert.deepEqual(data.authorizationServer.token_endpoint_auth_methods_supported,['none']);
  assert.ok(data.authorizationServer.scopes_supported.includes('offline_access'));
  assert.deepEqual(data.protectedResource.scopes_supported, ['editorial:catalog:read', 'editorial:sync:read', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:performance:read', 'editorial:layout:control', 'platform:external-ai-research:read', 'platform:external-ai-research:submit', 'platform:external-ai-research:admin']);
  assert.ok(!data.protectedResource.scopes_supported.includes('offline_access'));
  assert.equal(data.protectedResource.resource,'https://example.test/mcp');
  assert.deepEqual(data.protectedResource.authorization_servers,['https://example.test']);
  assert.equal(data.protectedResourcePath,'/.well-known/oauth-protected-resource/mcp');
});

test('rejects non-HTTPS or credential-bearing public MCP resource URLs', () => {
  for(const url of ['http://example.test/mcp','https://user:pass@example.test/mcp','https://example.test/mcp#fragment','not-a-url']){
    assert.throws(()=>buildEditorialMcpMetadata(url));
  }
});

test('Express mounts metadata discovery only when the MCP resource URL is configured', async () => {
  const source=await readFile(new URL('../src/index.js',import.meta.url),'utf8');
  assert.ok(source.includes("app.get('/.well-known/oauth-authorization-server'"));
  assert.ok(source.includes('metadata.protectedResourcePath'));
  assert.ok(source.includes('buildEditorialMcpMetadata(editorialMcpResourceUrl)'));
});
