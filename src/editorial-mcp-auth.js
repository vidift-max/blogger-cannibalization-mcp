import { sha256, safeEqual } from './security.js';

export function isEditorialMcpOriginAllowed(origin, env = process.env) {
  if (!origin) return true;
  const allowed = String(env.MCP_EDITORIAL_ALLOWED_ORIGINS || '')
    .split(',').map(value => value.trim()).filter(Boolean);
  return allowed.includes(origin);
}

export function isEditorialMcpMethodAllowed(method) {
  return String(method || '').toUpperCase() === 'POST';
}

export function isEditorialMcpConfigured(env = process.env) {
  const token = typeof env.MCP_EDITORIAL_TOKEN === 'string'
    ? env.MCP_EDITORIAL_TOKEN.trim() : '';
  const userId = String(env.MCP_EDITORIAL_USER_ID || '').trim();
  return Boolean(token && /^\d+$/.test(userId) && Number(userId) > 0);
}

export function editorialMcpUserId(env = process.env) {
  if (!isEditorialMcpConfigured(env)) return null;
  return Number(env.MCP_EDITORIAL_USER_ID);
}

export function authorizeEditorialMcpRequest(req, env = process.env) {
  if (!isEditorialMcpConfigured(env)) return false;
  const match = /^Bearer ([^\s]+)$/i.exec(String(req.headers?.authorization || ''));
  if (!match) return false;
  return safeEqual(sha256(match[1]), sha256(env.MCP_EDITORIAL_TOKEN.trim()));
}

// Resolve the tenant exclusively from a hashed, server-stored credential.
// The environment credential remains a temporary single-account fallback.
export async function authenticateEditorialMcpRequest(req, dbQuery, env = process.env) {
  const match = /^Bearer ([^\s]+)$/i.exec(String(req.headers?.authorization || ''));
  if (!match) return null;
  const tokenHash = sha256(match[1]);
  if (typeof dbQuery === 'function') {
    try {
      const found = await dbQuery(
        `UPDATE editorial_mcp_credentials SET last_used_at=now()
         WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()
         RETURNING id,user_id,scopes`,
        [tokenHash]
      );
      if (found.rowCount) {
        return { userId: Number(found.rows[0].user_id), credentialId: found.rows[0].id, scopes: Array.isArray(found.rows[0].scopes) ? found.rows[0].scopes : [], legacy: false };
      }
    } catch (error) {
      if (error?.code !== '42P01') throw error;
    }
  }
  if (isEditorialMcpConfigured(env) &&
      safeEqual(tokenHash, sha256(env.MCP_EDITORIAL_TOKEN.trim()))) {
    return { userId: editorialMcpUserId(env), credentialId: null, scopes: ['editorial:read'], legacy: true };
  }
  return null;
}

export function syncAgeSeconds(syncedAt, now = Date.now()) {
  if (!syncedAt) return null;
  const ms = now - new Date(syncedAt).getTime();
  return Number.isFinite(ms) && ms >= 0 ? Math.floor(ms / 1000) : null;
}

export function syncFreshness(syncedAt, now = Date.now(), maxAgeSeconds = 86400) {
  const age = syncAgeSeconds(syncedAt, now);
  const configured = Number(maxAgeSeconds);
  const maxAge = Number.isFinite(configured) && configured >= 0 ? configured : 86400;
  return {
    status: age === null ? 'unknown' : age <= maxAge ? 'fresh' : 'stale',
    max_age_seconds: maxAge
  };
}

export function editorialUseWarning(status) {
  if (status === 'fresh') return null;
  if (status === 'stale') return 'Editorial corpus is stale. Refresh the Blogger catalog before relying on this result.';
  return 'Editorial corpus freshness is unknown. Refresh the Blogger catalog before relying on this result.';
}

export function authorizeEditorialSyncRequest(req, env = process.env) {
  const acceptedTokens = [
    env.EDITORIAL_SYNC_SERVICE_TOKEN,
    env.MCP_EDITORIAL_TOKEN
  ].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
  if (!acceptedTokens.length) return false;
  const match = /^Bearer ([^\s]+)$/i.exec(String(req.headers?.authorization || ''));
  if (!match) return false;
  const suppliedHash = sha256(match[1]);
  return acceptedTokens.some(token => safeEqual(suppliedHash, sha256(token)));
}
