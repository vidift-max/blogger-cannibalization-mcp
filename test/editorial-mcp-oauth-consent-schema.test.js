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
