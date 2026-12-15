import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditorialMcpConsentStore } from '../src/editorial-mcp-oauth-consent.js';

const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const sessionHash = 'a'.repeat(64);
const base = {
  userId: '42',
  sessionHash,
  clientId: '123e4567-e89b-42d3-a456-426614174000',
  redirectUri: 'https://client.example/callback',
  codeChallenge: challenge,
  codeChallengeMethod: 'S256',
  scope: 'editorial:catalog:read editorial:sync:read offline_access',
  resource: 'https://blogger-cannibalization-ai.onrender.com/mcp',
  expectedResource: 'https://blogger-cannibalization-ai.onrender.com/mcp'
};

test('consent request stores only transaction hash and requires enabled external connections', async () => {
  const calls = [];
  const store = createEditorialMcpConsentStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('SELECT redirect_uris')) {
        return { rowCount: 1, rows: [{ redirect_uris: [base.redirectUri] }] };
      }
      return { rowCount: 1, rows: [{ transaction_hash: values[0] }] };
    }
  });
  const created = await store.createRequest(base);
  assert.ok(created.transaction.length >= 40);
  assert.equal(created.expiresInSeconds, 600);
  assert.match(calls[1].sql, /external_connections_enabled=TRUE/);
  assert.equal(calls[1].values[0].length, 64);
  assert.notEqual(calls[1].values[0], created.transaction);
  assert.equal(calls[1].values[1], base.userId);
  assert.equal(calls[1].values[2], sessionHash);
  assert.equal(calls[1].values[6], 'editorial:catalog:read editorial:sync:read offline_access');
});

test('consent request rejects disabled setting, unsafe redirect, resource and PKCE', async () => {
  const store = createEditorialMcpConsentStore({
    async query(sql) {
      if (sql.includes('SELECT redirect_uris')) return { rowCount: 1, rows: [{ redirect_uris: [base.redirectUri] }] };
      return { rowCount: 0, rows: [] };
    }
  });
  await assert.rejects(store.createRequest(base), /external_connections_disabled/);
  await assert.rejects(store.createRequest({ ...base, redirectUri: 'https://evil.example/callback' }), /invalid_redirect_uri/);
  await assert.rejects(store.createRequest({ ...base, resource: 'https://evil.example/mcp' }), /invalid_resource/);
  await assert.rejects(store.createRequest({ ...base, codeChallengeMethod: 'plain' }), /invalid_code_challenge/);
});

test('pending consent is bound to the same user and browser session', async () => {
  let values;
  const store = createEditorialMcpConsentStore({
    async query(_sql, params) {
      values = params;
      return { rowCount: 1, rows: [{ user_id: '42', client_name: 'ChatGPT' }] };
    }
  });
  const pending = await store.getPendingRequest({
    transaction: 'x'.repeat(43), userId: '42', sessionHash
  });
  assert.equal(pending.client_name, 'ChatGPT');
  assert.equal(values[1], '42');
  assert.equal(values[2], sessionHash);
  assert.equal(await store.getPendingRequest({
    transaction: 'x'.repeat(43), userId: '0', sessionHash
  }), null);
});

test('approval atomically consumes request and issues a hashed code only for an owned blog', async () => {
  let captured;
  const store = createEditorialMcpConsentStore({
    async query(sql, values) {
      captured = { sql, values };
      return { rowCount: 1, rows: [{
        redirect_uri: base.redirectUri,
        state: 'client-state'
      }] };
    }
  });
  const approved = await store.approveRequest({
    transaction: 'x'.repeat(43), userId: '42', sessionHash, blogId: '9'
  });
  assert.ok(approved.code.length >= 40);
  assert.equal(approved.redirectUri, base.redirectUri);
  assert.equal(approved.state, 'client-state');
  assert.match(captured.sql, /consumed_at=now\(\)/);
  assert.match(captured.sql, /external_connections_enabled=TRUE/);
  assert.match(captured.sql, /b.id=\$4 AND b.user_id=r.user_id/);
  assert.match(captured.sql, /INSERT INTO editorial_mcp_authorization_codes/);
  assert.equal(captured.values[0].length, 64);
  assert.equal(captured.values[4].length, 64);
  assert.notEqual(captured.values[4], approved.code);
});

test('approval rejects malformed identifiers without database access', async () => {
  let called = false;
  const store = createEditorialMcpConsentStore({ async query() { called = true; } });
  assert.equal(await store.approveRequest({
    transaction: 'x'.repeat(43), userId: '42', sessionHash, blogId: '0'
  }), null);
  assert.equal(called, false);
});
