import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('OAuth diagnostics uses the signed-in session and CSRF protection, not disabled legacy MCP auth', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const start = source.indexOf("app.post('/internal/oauth-diagnostics'");
  const end = source.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = source.slice(start, end);
  assert.ok(route.includes('currentUser, requireCsrf'));
  assert.ok(route.includes('const userId = String(req.user.id)'));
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
  assert.ok(!/\b(?:INSERT|UPDATE|DELETE|refreshAccessToken|refreshToken)\b/i.test(route));
  assert.ok(!route.includes('res.json({ encrypted_access_token'));
  assert.ok(!route.includes('res.json({ access_token'));
});
