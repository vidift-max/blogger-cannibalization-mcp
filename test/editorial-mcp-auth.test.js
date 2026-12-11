import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditorialMcpConfigured,
  editorialMcpUserId,
  authorizeEditorialMcpRequest,
  isEditorialMcpOriginAllowed,
  isEditorialMcpMethodAllowed,
  syncFreshness,
  editorialUseWarning
} from '../src/editorial-mcp-auth.js';

const legacyEnv = {
  MCP_EDITORIAL_TOKEN: 'test-editorial-token',
  MCP_EDITORIAL_USER_ID: '42'
};

test('legacy global MCP credentials are rejected until per-user OAuth exists', () => {
  assert.equal(isEditorialMcpConfigured(legacyEnv), false);
  assert.equal(editorialMcpUserId(legacyEnv), null);
  assert.equal(authorizeEditorialMcpRequest({
    headers: { authorization: 'Bearer test-editorial-token' }
  }, legacyEnv), false);
  assert.equal(authorizeEditorialMcpRequest({
    headers: { authorization: 'Bearer wrong' }
  }, legacyEnv), false);
  assert.equal(authorizeEditorialMcpRequest({ headers: {} }, legacyEnv), false);
});

test('MCP accepts only POST and configured browser origins', () => {
  assert.equal(isEditorialMcpMethodAllowed('POST'), true);
  assert.equal(isEditorialMcpMethodAllowed('GET'), false);
  assert.equal(isEditorialMcpOriginAllowed('', legacyEnv), true);
  assert.equal(isEditorialMcpOriginAllowed('https://trusted.example', {
    ...legacyEnv, MCP_EDITORIAL_ALLOWED_ORIGINS: 'https://trusted.example'
  }), true);
  assert.equal(isEditorialMcpOriginAllowed('https://other.example', {
    ...legacyEnv, MCP_EDITORIAL_ALLOWED_ORIGINS: 'https://trusted.example'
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

test('MCP OAuth schema isolates grants by user, client and owned Blogger', () => {
  const sql = readFileSync(new URL('../db/migrations/025_editorial_mcp_oauth_grants.sql', import.meta.url), 'utf8');
  assert.match(sql, /editorial_mcp_user_settings/);
  assert.match(sql, /external_connections_enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(sql, /editorial_mcp_authorization_codes/);
  assert.match(sql, /code_challenge_method TEXT NOT NULL CHECK \(code_challenge_method = 'S256'\)/);
  assert.match(sql, /FOREIGN KEY \(blog_id, user_id\) REFERENCES blogs\(id, user_id\)/);
  assert.match(sql, /editorial_mcp_refresh_tokens/);
  assert.match(sql, /family_id UUID NOT NULL/);
  assert.match(sql, /consumed_at TIMESTAMPTZ/);
  assert.match(sql, /editorial_mcp_access_tokens/);
  assert.doesNotMatch(sql, /access_token TEXT NOT NULL/);
});
