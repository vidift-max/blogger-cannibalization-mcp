import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedEditorialMcpRedirectUri } from '../src/editorial-mcp-oauth-primitives.js';

test('accepts only exact HTTPS ChatGPT and Claude MCP callback routes', () => {
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector/oauth/callback_123'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://evil.example/callback'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('http://chatgpt.com/connector_platform_oauth_redirect'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com.evil.example/connector_platform_oauth_redirect'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect?next=https://evil.example'), false);
  assert.equal(isAllowedEditorialMcpRedirectUri('https://claude.ai.evil.example/api/mcp/auth_callback'), false);
});
