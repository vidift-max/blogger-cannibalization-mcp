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
  const match = /^Bearer ([^\s]+)$/i.exec(String(req.headers.authorization || ''));
  if (!match) return false;
  return safeEqual(sha256(match[1]), sha256(env.MCP_EDITORIAL_TOKEN.trim()));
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
