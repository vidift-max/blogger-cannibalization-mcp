import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('MCP consent request schema binds browser session, client and optional owned Blogger', () => {
  const sql = readFileSync(new URL('../db/migrations/026_editorial_mcp_authorization_requests.sql', import.meta.url), 'utf8');
  assert.match(sql, /editorial_mcp_authorization_requests/);
  assert.match(sql, /transaction_hash CHAR\(64\) PRIMARY KEY/);
  assert.match(sql, /session_hash CHAR\(64\) NOT NULL/);
  assert.match(sql, /client_id TEXT NOT NULL REFERENCES editorial_mcp_clients/);
  assert.match(sql, /FOREIGN KEY \(blog_id, user_id\) REFERENCES blogs\(id, user_id\)/);
  assert.match(sql, /code_challenge_method TEXT NOT NULL CHECK \(code_challenge_method = 'S256'\)/);
  assert.match(sql, /expires_at TIMESTAMPTZ NOT NULL/);
  assert.match(sql, /consumed_at TIMESTAMPTZ/);
  assert.doesNotMatch(sql, /transaction_secret TEXT|session_id TEXT/);
});

test('MCP access tokens share a family identifier with their rotating refresh grant', () => {
  const sql = readFileSync(new URL('../db/migrations/025_editorial_mcp_oauth_grants.sql', import.meta.url), 'utf8');
  const access = sql.split('CREATE TABLE IF NOT EXISTS editorial_mcp_access_tokens (')[1]?.split(');')[0] || '';
  assert.match(access, /family_id UUID NOT NULL/);
  assert.match(access, /FOREIGN KEY \(blog_id, user_id\) REFERENCES blogs\(id, user_id\)/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS editorial_mcp_refresh_tokens/);
});

test('composite Blogger ownership index exists before OAuth migrations create foreign keys', () => {
  const grants = readFileSync(new URL('../db/migrations/025_editorial_mcp_oauth_grants.sql', import.meta.url), 'utf8');
  const indexAt = grants.indexOf('CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_unique_idx');
  const firstOAuthTableAt = grants.indexOf('CREATE TABLE IF NOT EXISTS editorial_mcp_user_settings');
  assert.ok(indexAt >= 0 && firstOAuthTableAt > indexAt);
  assert.match(grants, /ON blogs\(id, user_id\)/);
  const selected = readFileSync(new URL('../db/migrations/027_editorial_selected_blog.sql', import.meta.url), 'utf8');
  assert.match(selected, /CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_unique_idx/);
});
