import crypto from 'node:crypto';
import { sha256 } from './security.js';

export const EDITORIAL_MCP_SCOPES = Object.freeze([
  'editorial:catalog:read',
  'editorial:sync:read',
  'editorial:monetization:read',
  'editorial:monetization:submit',
  'editorial:performance:read',
  'editorial:layout:control',
  'platform:external-ai-research:read',
  'platform:external-ai-research:submit',
  'platform:external-ai-research:admin'
]);
export const EDITORIAL_MCP_REFRESH_SCOPE = 'offline_access';

export const EDITORIAL_MCP_ALLOWED_REDIRECT_HOSTS = Object.freeze(['chatgpt.com', 'claude.ai']);

export function isAllowedEditorialMcpRedirectUri(redirectUri) {
  if (typeof redirectUri !== 'string') return false;
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password || parsed.hash || parsed.search) return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'chatgpt.com') return parsed.pathname === '/connector_platform_oauth_redirect' || (parsed.pathname.startsWith('/connector/oauth/') && /^[A-Za-z0-9_-]{1,160}$/.test(parsed.pathname.slice('/connector/oauth/'.length)));
    if (host === 'claude.ai') return parsed.pathname === '/api/mcp/auth_callback';
    return false;
  } catch { return false; }
}

export const EDITORIAL_MCP_ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
export const EDITORIAL_MCP_REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const EDITORIAL_MCP_AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;

const PKCE_VALUE = /^[A-Za-z0-9._~-]{43,128}$/;
const BASE64URL_SHA256 = /^[A-Za-z0-9_-]{43}$/;

export function normalizeEditorialMcpScopes(value) {
  const requested = Array.isArray(value)
    ? value.flatMap(item => String(item).trim().split(/\s+/))
    : String(value || '').trim().split(/\s+/);
  const scopes = [...new Set(requested.filter(Boolean))];
  const hasEditorialScope = scopes.some(scope => EDITORIAL_MCP_SCOPES.includes(scope));
  const hasOnlySupportedScopes = scopes.every(scope =>
    EDITORIAL_MCP_SCOPES.includes(scope) || scope === EDITORIAL_MCP_REFRESH_SCOPE
  );
  if (!hasEditorialScope || !hasOnlySupportedScopes) throw new Error('invalid_scope');
  return scopes.sort();
}

export function validateEditorialMcpPkceChallenge(challenge, method) {
  if (method !== 'S256' || typeof challenge !== 'string' ||
      !BASE64URL_SHA256.test(challenge)) {
    throw new Error('invalid_code_challenge');
  }
  return challenge;
}

export function verifyEditorialMcpPkce(verifier, challenge, method = 'S256') {
  try {
    validateEditorialMcpPkceChallenge(challenge, method);
  } catch {
    return false;
  }
  if (typeof verifier !== 'string' || !PKCE_VALUE.test(verifier)) return false;
  const actual = crypto.createHash('sha256').update(verifier, 'ascii')
    .digest('base64url');
  const left = Buffer.from(actual);
  const right = Buffer.from(challenge);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function isExactRegisteredRedirectUri(redirectUri, registeredUris) {
  if (typeof redirectUri !== 'string' || !Array.isArray(registeredUris) ||
      !registeredUris.includes(redirectUri)) return false;
  try {
    const parsed = new URL(redirectUri);
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (parsed.protocol !== 'https:' &&
        !(parsed.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isExpectedEditorialMcpResource(resource, expectedResource) {
  if (typeof resource !== 'string' || typeof expectedResource !== 'string' ||
      !resource || resource !== expectedResource) return false;
  try {
    const parsed = new URL(resource);
    return parsed.protocol === 'https:' && !parsed.username &&
      !parsed.password && !parsed.hash;
  } catch {
    return false;
  }
}

export function createEditorialMcpOpaqueToken(bytes = 32) {
  if (!Number.isInteger(bytes) || bytes < 32 || bytes > 64) {
    throw new Error('invalid_token_entropy');
  }
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashEditorialMcpToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,128}$/.test(token)) {
    throw new Error('invalid_token');
  }
  return sha256(token);
}

export function parseEditorialMcpBearerToken(header) {
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9_-]{40,128})$/i.exec(header.trim());
  return match ? match[1] : null;
}
