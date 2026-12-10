import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditorialMcpConfigured,
  editorialMcpUserId,
  authorizeEditorialMcpRequest,
  authenticateEditorialMcpRequest,
  authorizeEditorialSyncRequest,
  isEditorialMcpOriginAllowed,
  isEditorialMcpMethodAllowed,
  syncFreshness,
  editorialUseWarning
} from '../src/editorial-mcp-auth.js';

const env = {
  MCP_EDITORIAL_TOKEN: 'test-editorial-token',
  MCP_EDITORIAL_USER_ID: '42'
};

test('MCP requires a bearer token and a positive numeric user scope', () => {
  assert.equal(isEditorialMcpConfigured(env), true);
  assert.equal(editorialMcpUserId(env), 42);
  assert.equal(isEditorialMcpConfigured({ MCP_EDITORIAL_TOKEN: 'x' }), false);
  assert.equal(isEditorialMcpConfigured({ ...env, MCP_EDITORIAL_USER_ID: '0' }), false);
  assert.equal(isEditorialMcpConfigured({ ...env, MCP_EDITORIAL_USER_ID: '42 OR 1=1' }), false);
});

test('MCP bearer token comparison accepts only the configured credential', () => {
  assert.equal(authorizeEditorialMcpRequest({ headers: { authorization: 'Bearer test-editorial-token' } }, env), true);
  assert.equal(authorizeEditorialMcpRequest({ headers: { authorization: 'Bearer wrong' } }, env), false);
  assert.equal(authorizeEditorialMcpRequest({ headers: {} }, env), false);
});

test('MCP accepts only POST and configured browser origins', () => {
  assert.equal(isEditorialMcpMethodAllowed('POST'), true);
  assert.equal(isEditorialMcpMethodAllowed('GET'), false);
  assert.equal(isEditorialMcpOriginAllowed('', env), true);
  assert.equal(isEditorialMcpOriginAllowed('https://trusted.example', {
    ...env, MCP_EDITORIAL_ALLOWED_ORIGINS: 'https://trusted.example'
  }), true);
  assert.equal(isEditorialMcpOriginAllowed('https://other.example', {
    ...env, MCP_EDITORIAL_ALLOWED_ORIGINS: 'https://trusted.example'
  }), false);
});

test('MCP freshness warns when the catalog is stale or unknown', () => {
  const now = Date.parse('2026-11-20T22:00:10Z');
  assert.equal(syncFreshness('2026-11-20T22:00:00Z', now, 60).status, 'fresh');
  assert.equal(syncFreshness('2026-11-20T21:00:00Z', now, 60).status, 'stale');
  assert.equal(syncFreshness(null, now, 60).status, 'unknown');
  assert.match(editorialUseWarning('stale'), /stale/i);
  assert.match(editorialUseWarning('unknown'), /unknown/i);
});

test('MCP resolves the tenant from the stored token hash, not caller input', async () => {
  const calls = [];
  const lookup = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('UPDATE editorial_mcp_credentials')) {
      return { rowCount: 1, rows: [{ id: 7, user_id: '84', scopes: ['editorial:read'] }] };
    }
    return { rowCount: 1, rows: [] };
  };
  const auth = await authenticateEditorialMcpRequest({
    headers: { authorization: 'Bearer customer-secret-token' },
    body: { user_id: 999 }
  }, lookup, {});
  assert.equal(auth.userId, 84);
  assert.equal(auth.credentialId, 7);
  assert.equal(auth.legacy, false);
  assert.deepEqual(auth.scopes, ['editorial:read']);
  assert.match(calls[0].sql, /revoked_at IS NULL AND expires_at>now\(\)/);
  assert.notEqual(calls[0].params[0], 'customer-secret-token');
  assert.equal(calls.length, 1);
});

test('MCP rejects revoked, expired, and unknown customer tokens', async () => {
  const lookup = async () => ({ rowCount: 0, rows: [] });
  const auth = await authenticateEditorialMcpRequest({
    headers: { authorization: 'Bearer revoked-token' }
  }, lookup, {});
  assert.equal(auth, null);
});

test('MCP retains the legacy environment credential only as a migration fallback', async () => {
  const auth = await authenticateEditorialMcpRequest({
    headers: { authorization: 'Bearer test-editorial-token' }
  }, async () => ({ rowCount: 0, rows: [] }), env);
  assert.equal(auth.userId, 42);
  assert.equal(auth.legacy, true);
});

test('internal editorial scheduler uses a dedicated service token without a fixed user ID', () => {
  const req = { headers: { authorization: 'Bearer scheduler-service-secret' } };
  assert.equal(authorizeEditorialSyncRequest(req, { EDITORIAL_SYNC_SERVICE_TOKEN: 'scheduler-service-secret' }), true);
  assert.equal(authorizeEditorialSyncRequest(req, { EDITORIAL_SYNC_SERVICE_TOKEN: 'different-secret' }), false);
});

test('internal editorial scheduler temporarily accepts the legacy Render token', () => {
  const req = { headers: { authorization: 'Bearer legacy-service-secret' } };
  assert.equal(authorizeEditorialSyncRequest(req, { MCP_EDITORIAL_TOKEN: 'legacy-service-secret' }), true);
});
