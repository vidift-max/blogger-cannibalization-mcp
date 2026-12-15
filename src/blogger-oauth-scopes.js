export const BLOGGER_READONLY_SCOPE = 'https://www.googleapis.com/auth/blogger.readonly';
export const BLOGGER_WRITE_SCOPE = 'https://www.googleapis.com/auth/blogger';

export function normalizeOAuthScopes(value) {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/\s+/)
      : [];
  return [...new Set(values.map(scope => String(scope || '').trim()).filter(Boolean))];
}

export function mergeOAuthScopes(previous, granted) {
  return [...new Set([...normalizeOAuthScopes(previous), ...normalizeOAuthScopes(granted)])];
}

export function hasBloggerReadScope(scopes) {
  const normalized = normalizeOAuthScopes(scopes);
  return normalized.includes(BLOGGER_READONLY_SCOPE) || normalized.includes(BLOGGER_WRITE_SCOPE);
}

export function hasBloggerWriteScope(scopes) {
  return normalizeOAuthScopes(scopes).includes(BLOGGER_WRITE_SCOPE);
}
