import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EDITORIAL_MCP_SCOPES,
  EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS,
  EDITORIAL_MCP_AUTHORIZATION_CODE_TTL_SECONDS,
  normalizeEditorialMcpScopes,
  validateEditorialMcpPkceChallenge,
  verifyEditorialMcpPkce,
  isExactRegisteredRedirectUri,
  isAllowedEditorialMcpRedirectUri,
  isExpectedEditorialMcpResource,
  createEditorialMcpOpaqueToken,
  hashEditorialMcpToken,
  parseEditorialMcpBearerToken
} from '../src/editorial-mcp-oauth-primitives.js';

test('MCP OAuth exposes editorial and separately consented monetization scopes', () => {
  assert.deepEqual(EDITORIAL_MCP_SCOPES, [
    'editorial:catalog:read', 'editorial:sync:read', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:performance:read', 'editorial:layout:control', 'platform:external-ai-research:read', 'platform:external-ai-research:submit', 'platform:external-ai-research:admin'
  ]);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'editorial:sync:read editorial:catalog:read editorial:monetization:read editorial:monetization:submit editorial:catalog:read'
  ), ['editorial:catalog:read', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:sync:read']);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'offline_access editorial:catalog:read'
  ), ['editorial:catalog:read', 'offline_access']);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'editorial:sync:read offline_access editorial:catalog:read editorial:monetization:read editorial:monetization:submit'
  ), ['editorial:catalog:read', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:sync:read', 'offline_access']);
  assert.deepEqual(normalizeEditorialMcpScopes('platform:external-ai-research:read platform:external-ai-research:submit platform:external-ai-research:admin editorial:catalog:read'), ['editorial:catalog:read','platform:external-ai-research:admin','platform:external-ai-research:read','platform:external-ai-research:submit']);
  assert.throws(() => normalizeEditorialMcpScopes('offline_access'));
  assert.throws(() => normalizeEditorialMcpScopes('publish edit'));
  assert.throws(() => normalizeEditorialMcpScopes(''));
});

test('PKCE accepts S256 only and verifies the RFC 7636 test vector', () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  assert.equal(validateEditorialMcpPkceChallenge(challenge, 'S256'), challenge);
  assert.equal(verifyEditorialMcpPkce(verifier, challenge, 'S256'), true);
  assert.equal(verifyEditorialMcpPkce(verifier, challenge, 'plain'), false);
  assert.equal(verifyEditorialMcpPkce('short', challenge, 'S256'), false);
  assert.throws(() => validateEditorialMcpPkceChallenge(challenge, 'plain'));
});

test('redirect URI must exactly match registration and use secure transport', () => {
  const registered = ['https://client.example/callback?tenant=1', 'http://127.0.0.1:3456/callback'];
  assert.equal(isExactRegisteredRedirectUri(registered[0], registered), true);
  assert.equal(isExactRegisteredRedirectUri('https://client.example/callback', registered), false);
  assert.equal(isExactRegisteredRedirectUri('http://evil.example/callback', ['http://evil.example/callback']), false);
  assert.equal(isExactRegisteredRedirectUri('https://user:pass@client.example/callback', ['https://user:pass@client.example/callback']), false);
  assert.equal(isExactRegisteredRedirectUri('https://client.example/callback#fragment', ['https://client.example/callback#fragment']), false);
});

test('resource identifier is exact and HTTPS; no audience substitution', () => {
  const resource = 'https://blogger-cannibalization-ai.onrender.com/mcp';
  assert.equal(isExpectedEditorialMcpResource(resource, resource), true);
  assert.equal(isExpectedEditorialMcpResource(resource + '/', resource), false);
  assert.equal(isExpectedEditorialMcpResource('http://example.com/mcp', 'http://example.com/mcp'), false);
});

test('opaque tokens have high entropy and only their hash is suitable for storage', () => {
  const token = createEditorialMcpOpaqueToken();
  assert.equal(token.length >= 40, true);
  assert.equal(hashEditorialMcpToken(token).length, 64);
  assert.throws(() => createEditorialMcpOpaqueToken(16));
  assert.throws(() => hashEditorialMcpToken('short'));
  assert.equal(parseEditorialMcpBearerToken('Bearer ' + token), token);
  assert.equal(parseEditorialMcpBearerToken('Basic ' + token), null);
  assert.equal(parseEditorialMcpBearerToken('Bearer ' + token + ' extra'), null);
});

test('authorization code and access token TTLs stay deliberately short', () => {
  assert.equal(EDITORIAL_MCP_AUTHORIZATION_CODE_TTL_SECONDS, 300);
  assert.equal(EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS, 600);
});


test('OAuth callback allowlist accepts only exact ChatGPT and Claude MCP callback routes', () => {
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector/oauth/abc_123'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/api/mcp/auth_callback/extra'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://evil.example/api/mcp/auth_callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai.evil.example/api/mcp/auth_callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/api/mcp/auth_callback?next=https://evil.example'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('http://claude.ai/api/mcp/auth_callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai:444/api/mcp/auth_callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com:444/connector_platform_oauth_redirect'), false);
});
