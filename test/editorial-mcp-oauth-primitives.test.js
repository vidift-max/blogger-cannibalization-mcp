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
  EDITORIAL_MCP_ALLOWED_REDIRECT_HOSTS,
  isExpectedEditorialMcpResource,
  createEditorialMcpOpaqueToken,
  hashEditorialMcpToken,
  parseEditorialMcpBearerToken
} from '../src/editorial-mcp-oauth-primitives.js';

test('MCP OAuth exposes supported read scopes and a separate Layout companion control scope', () => {
  assert.deepEqual(EDITORIAL_MCP_SCOPES, [
    'editorial:catalog:read', 'editorial:sync:read', 'editorial:performance:read', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:layout:control'
  ]);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'editorial:sync:read editorial:catalog:read editorial:performance:read editorial:monetization:read editorial:layout:control editorial:monetization:submit editorial:catalog:read'
  ), ['editorial:catalog:read', 'editorial:layout:control', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:performance:read', 'editorial:sync:read']);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'offline_access editorial:catalog:read'
  ), ['editorial:catalog:read', 'offline_access']);
  assert.deepEqual(normalizeEditorialMcpScopes(
    'editorial:sync:read offline_access editorial:catalog:read editorial:performance:read editorial:monetization:read editorial:layout:control editorial:monetization:submit'
  ), ['editorial:catalog:read', 'editorial:layout:control', 'editorial:monetization:read', 'editorial:monetization:submit', 'editorial:performance:read', 'editorial:sync:read', 'offline_access']);
  assert.deepEqual(normalizeEditorialMcpScopes('editorial:layout:control'), ['editorial:layout:control']);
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

test('only exact ChatGPT and Claude redirect hosts are allowed for MCP clients', () => {
  assert.deepEqual(EDITORIAL_MCP_ALLOWED_REDIRECT_HOSTS, ['chatgpt.com', 'claude.ai']);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector/oauth/callback'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://sub.chatgpt.com/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com.evil.example/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/unknown/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/other/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://evil.example/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('http://127.0.0.1:3456/callback'), false);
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
