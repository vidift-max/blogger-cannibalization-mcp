import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('OAuth diagnostics authenticates the one-time workflow caller and scopes it to the configured admin user', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const start = source.indexOf("app.post('/internal/oauth-diagnostics'");
  const end = source.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = source.slice(start, end);
  assert.ok(route.includes('OAUTH_DIAGNOSTICS_TOKEN'));
  assert.ok(route.includes('MIGRATION_ALLOWED_USER_ID'));
  assert.ok(route.includes("if (!/^[1-9]\\d*$/.test(userId))"));
  assert.ok(route.includes("authorization.match(/^Bearer"));
  assert.ok(route.includes('safeEqual(sha256(match[1]), sha256(expectedToken))'));
  assert.ok(!route.includes('authorizeEditorialMcpRequest'));
  assert.ok(!route.includes('editorialMcpUserId'));
});

test('OAuth diagnostics returns encryption metadata only and performs no token refresh or database write', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const start = source.indexOf("app.post('/internal/oauth-diagnostics'");
  const end = source.indexOf("\n});", start);
  const route = source.slice(start, end);
  assert.ok(route.includes('SELECT encrypted_access_token, encrypted_refresh_token, updated_at'));
  assert.ok(route.includes('inspectEncryptedSecret(row.encrypted_access_token)'));
  assert.ok(route.includes('inspectEncryptedSecret(row.encrypted_refresh_token)'));
  const query = route.match(/pool\.query\(([\s\S]*?)\);/)?.[1] || '';
  assert.ok(query.includes('SELECT encrypted_access_token, encrypted_refresh_token, updated_at'));
  assert.ok(!/\b(?:INSERT|UPDATE|DELETE)\b/i.test(query));
  assert.ok(!route.includes('res.json({ encrypted_access_token'));
  assert.ok(!route.includes('res.json({ access_token'));
});
