import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditorialMcpTokenStore } from '../src/editorial-mcp-oauth-tokens.js';

const clientId = '123e4567-e89b-42d3-a456-426614174000';
const resource = 'https://blogger-cannibalization-ai.onrender.com/mcp';
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const code = 'a'.repeat(43);
const refreshToken = 'b'.repeat(43);
const accessToken = 'c'.repeat(43);
const grant = {
  code_hash: 'd'.repeat(64), user_id: '42', client_id: clientId, blog_id: '9',
  redirect_uri: 'https://client.example/callback', code_challenge: challenge,
  code_challenge_method: 'S256', scope: 'editorial:catalog:read editorial:sync:read offline_access',
  resource
};

test('authorization code exchange validates PKCE and stores only token hashes', async () => {
  const calls = [];
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT code_hash')) return { rowCount: 1, rows: [grant] };
      return { rowCount: 1, rows: [{ token_hash: values[5] }] };
    }
  });
  const tokens = await store.exchangeAuthorizationCode({
    code, clientId, redirectUri: grant.redirect_uri, codeVerifier: verifier, resource
  });
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.expires_in, 600);
  assert.ok(tokens.access_token.length >= 40);
  assert.ok(tokens.refresh_token.length >= 40);
  assert.equal(tokens.scope, grant.scope);
  assert.ok(tokens.scope.split(/\\s+/).includes('offline_access'));
  assert.notEqual(calls[1].values[5], tokens.access_token);
  assert.notEqual(calls[1].values[6], tokens.refresh_token);
  assert.match(calls[1].sql, /consumed_at=now\(\)/);
  assert.match(calls[1].sql, /editorial_selected_blogs selected/);
  assert.match(calls[1].sql, /external_connections_enabled=TRUE/);
  assert.match(calls[1].sql, /family_id/);
});

test('authorization code exchange rejects wrong PKCE and does not consume code', async () => {
  let calls = 0;
  const store = createEditorialMcpTokenStore({
    async query(sql) {
      calls++;
      if (sql.includes('SELECT code_hash')) return { rowCount: 1, rows: [grant] };
      throw new Error('code_must_not_be_consumed');
    }
  });
  await assert.rejects(store.exchangeAuthorizationCode({
    code, clientId, redirectUri: grant.redirect_uri, codeVerifier: 'x'.repeat(43), resource
  }), /invalid_grant/);
  assert.equal(calls, 1);
});

test('refresh rotates tokens and binds new tokens to the same grant family', async () => {
  const calls = [];
  const refreshGrant = {
    token_hash: 'e'.repeat(64), family_id: 'f2e9d9aa-34c1-4e50-8d34-9d1bba5f8a22',
    user_id: '42', client_id: clientId, blog_id: '9',
    scope: 'editorial:catalog:read', resource, expires_at: new Date(Date.now() + 86400000),
    consumed_at: null, revoked_at: null, selection_valid: true
  };
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT r.token_hash,r.family_id')) return { rowCount: 1, rows: [refreshGrant] };
      return { rowCount: 1, rows: [{ token_hash: values[3] }] };
    }
  });
  const tokens = await store.refreshAccessToken({ refreshToken, clientId, resource });
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);
  assert.equal(tokens.scope, refreshGrant.scope);
  assert.match(calls[1].sql, /SET consumed_at=now\(\)/);
  assert.match(calls[1].sql, /editorial_selected_blogs selected/);
  assert.match(calls[1].sql, /external_connections_enabled=TRUE/);
  assert.match(calls[1].sql, /family_id/);
});

test('reuse of a consumed refresh token revokes its complete family', async () => {
  const calls = [];
  const refreshGrant = {
    token_hash: 'e'.repeat(64), family_id: 'f2e9d9aa-34c1-4e50-8d34-9d1bba5f8a22',
    user_id: '42', client_id: clientId, blog_id: '9',
    scope: 'editorial:catalog:read', resource, expires_at: new Date(Date.now() + 86400000),
    consumed_at: new Date(), revoked_at: null, selection_valid: true
  };
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT r.token_hash,r.family_id')) return { rowCount: 1, rows: [refreshGrant] };
      return { rowCount: 1, rows: [] };
    }
  });
  await assert.rejects(store.refreshAccessToken({ refreshToken, clientId, resource }), /refresh_token_reuse_detected/);
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(call => call.values[0] === refreshGrant.family_id));
  assert.ok(calls.slice(1).every(call => /family_id=\$1/.test(call.sql)));
});

test('refresh token is permanently revoked after the user selects another Blogger', async () => {
  const calls = [];
  const staleGrant = {
    token_hash: 'e'.repeat(64), family_id: 'f2e9d9aa-34c1-4e50-8d34-9d1bba5f8a22',
    user_id: '42', client_id: clientId, blog_id: '9',
    scope: 'editorial:catalog:read', resource,
    expires_at: new Date(Date.now() + 86400000),
    consumed_at: null, revoked_at: null, selection_valid: false
  };
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT r.token_hash,r.family_id')) return { rowCount: 1, rows: [staleGrant] };
      return { rowCount: 1, rows: [] };
    }
  });
  await assert.rejects(
    store.refreshAccessToken({ refreshToken, clientId, resource }),
    /invalid_grant/
  );
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(call => call.values[0] === staleGrant.family_id));
  assert.ok(calls.slice(1).every(call => /family_id=\$1/.test(call.sql)));
});

test('access validation enforces resource and every required scope', async () => {
  const accessGrant = {
    user_id: '42', client_id: clientId, blog_id: '9',
    scope: 'editorial:catalog:read editorial:sync:read', resource
  };
  let callCount = 0;
  const validationSql = [];
  const store = createEditorialMcpTokenStore({
    async query(sql) {
      callCount++;
      validationSql.push(sql);
      if (callCount === 1) return { rowCount: 1, rows: [accessGrant] };
      return { rowCount: 0, rows: [] };
    }
  });
  const validated = await store.validateAccessToken({
    token: accessToken, resource, requiredScopes: ['editorial:catalog:read']
  });
  assert.deepEqual(validated, {
    userId: '42', clientId, blogId: '9',
    scopes: ['editorial:catalog:read', 'editorial:sync:read'], resource
  });
  assert.match(validationSql[0], /editorial_mcp_user_settings/);
  assert.match(validationSql[0], /external_connections_enabled=TRUE/);
  assert.match(validationSql[0], /JOIN blogs b ON b.id=a.blog_id AND b.user_id=a.user_id/);
  assert.match(validationSql[0], /JOIN editorial_selected_blogs selected/);
  assert.match(validationSql[0], /selected.blog_id=a.blog_id/);
  assert.equal(await store.validateAccessToken({
    token: accessToken, resource: 'https://wrong.example/mcp'
  }), null);
  assert.equal(await store.validateAccessToken({
    token: accessToken, resource, requiredScopes: ['editorial:write']
  }), null);
});

test('revocation invalidates the entire refresh family', async () => {
  const calls = [];
  const familyId = 'f2e9d9aa-34c1-4e50-8d34-9d1bba5f8a22';
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT family_id')) return { rowCount: 1, rows: [{ family_id: familyId }] };
      return { rowCount: 1, rows: [] };
    }
  });
  assert.equal(await store.revokeToken({ token: refreshToken, clientId }), true);
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(1).every(call => call.values[0] === familyId));
});

test('disabling external connections immediately makes existing access tokens unusable', async () => {
  let sqlSeen = '';
  const store = createEditorialMcpTokenStore({
    async query(sql) {
      sqlSeen = sql;
      return { rowCount: 0, rows: [] };
    }
  });
  const validated = await store.validateAccessToken({
    token: accessToken, resource, requiredScopes: ['editorial:catalog:read']
  });
  assert.equal(validated, null);
  assert.match(sqlSeen, /external_connections_enabled=TRUE/);
});

test('revoking an access token also revokes its refresh-token family', async () => {
  const calls = [];
  const familyId = 'a9bdbfc8-9c4b-42ad-9b8d-44f3a3e0d217';
  const store = createEditorialMcpTokenStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT family_id FROM editorial_mcp_refresh_tokens')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT family_id FROM editorial_mcp_access_tokens')) {
        return { rowCount: 1, rows: [{ family_id: familyId }] };
      }
      return { rowCount: 1, rows: [] };
    }
  });
  assert.equal(await store.revokeToken({ token: accessToken, clientId }), true);
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(2).every(call => call.values[0] === familyId));
  assert.ok(calls.some(call => /UPDATE editorial_mcp_refresh_tokens/.test(call.sql)));
  assert.ok(calls.some(call => /UPDATE editorial_mcp_access_tokens/.test(call.sql)));
});
