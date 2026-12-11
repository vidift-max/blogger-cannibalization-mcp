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

// The legacy global bearer token binds every MCP client to one fixed user.
// It is not safe for a multi-tenant SaaS and is intentionally fail-closed.
// Re-enable MCP only after the per-user OAuth authorization server and
// request-scoped grant validation are implemented.
export function isEditorialMcpConfigured() {
  return false;
}

export function editorialMcpUserId() {
  return null;
}

export function authorizeEditorialMcpRequest() {
  return false;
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
