import test from 'node:test';
import assert from 'node:assert/strict';
import { createEditorialMcpClientsStore } from '../src/editorial-mcp-oauth-clients.js';

const client = {
  client_name: 'ChatGPT',
  client_uri: 'https://chatgpt.com',
  redirect_uris: ['https://chatgpt.com/connector/oauth/callback'],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  scope: 'editorial:catalog:read editorial:sync:read'
};

test('OAuth client registry stores only public clients with strict redirect URI allowlist', async () => {
  const calls = [];
  const store = createEditorialMcpClientsStore({
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO editorial_mcp_clients')) {
        return {
          rowCount: 1,
          rows: [{
            client_id: values[0],
            client_name: values[1],
            client_uri: values[2],
            redirect_uris: values[3],
            metadata: JSON.parse(values[5])
          }]
        };
      }
      return { rowCount: 0, rows: [] };
    }
  });
  const saved = await store.registerClient(client);
  assert.match(saved.client_id, /^[0-9a-f-]{36}$/i);
  assert.equal(saved.token_endpoint_auth_method, 'none');
  assert.deepEqual(saved.redirect_uris, client.redirect_uris);
  assert.equal(saved.client_secret, undefined);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /ON CONFLICT\(client_id\) DO NOTHING/);
  assert.doesNotMatch(calls[0].sql, /client_secret/);
});

test('OAuth client registry rejects confidential clients and unsafe redirects', async () => {
  const store = createEditorialMcpClientsStore({ async query() { throw new Error('must_not_query'); } });
  await assert.rejects(store.registerClient({
    ...client, token_endpoint_auth_method: 'client_secret_basic'
  }), /public_clients_only/);
  await assert.rejects(store.registerClient({
    ...client, client_uri: 'http://insecure.example/'
  }), /invalid_client_uri/);
  await assert.rejects(store.registerClient({
    ...client, redirect_uris: ['https://evil.example/callback#fragment']
  }), /invalid_redirect_uri/);
  await assert.rejects(store.registerClient({
    ...client, redirect_uris: ['http://evil.example/callback']
  }), /invalid_redirect_uri/);
  await assert.rejects(store.registerClient({
    ...client, grant_types: ['authorization_code', 'client_credentials']
  }), /unsupported_client_flow/);
  await assert.rejects(store.registerClient({
    ...client, response_types: ['token']
  }), /unsupported_client_flow/);
});

test('OAuth client lookup returns undefined for unknown or malformed identifiers', async () => {
  let queried = false;
  const store = createEditorialMcpClientsStore({
    async query() { queried = true; return { rowCount: 0, rows: [] }; }
  });
  assert.equal(await store.getClient(''), undefined);
  assert.equal(queried, false);
  assert.equal(await store.getClient('123e4567-e89b-42d3-a456-426614174000'), undefined);
  assert.equal(queried, true);
});
