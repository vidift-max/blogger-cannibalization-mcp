const POSITIVE_ID = /^[1-9]\d{0,18}$/;

function normalizeId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return String(value);
  }
  if (typeof value !== 'string' || !POSITIVE_ID.test(value)) return null;
  try {
    const parsed = BigInt(value);
    return parsed > 0n && parsed <= 9223372036854775807n ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Explicit, fail-closed allowlist for platform administration.
 * No role is inferred from email, account ownership, or migration access.
 */
export function isEditorialIntelligenceAdmin(userId, configuredIds) {
  const actual = normalizeId(userId);
  if (!actual || typeof configuredIds !== 'string') return false;
  const allowed = configuredIds.split(',').map(value => normalizeId(value.trim())).filter(Boolean);
  return allowed.includes(actual);
}
