export function buildDatabaseConnectionString(value, { production = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('database_url_required');
  }
  if (!production) return value;

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('database_url_invalid');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('database_url_invalid');
  }

  // node-postgres currently treats prefer/require/verify-ca as verify-full,
  // but its next major version will adopt weaker libpq semantics for those
  // modes. State the intended certificate + hostname verification explicitly.
  url.searchParams.set('sslmode', 'verify-full');
  return url.toString();
}
