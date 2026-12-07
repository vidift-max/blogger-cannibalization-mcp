const MAX_POSTGRES_BIGINT = 9223372036854775807n;

/**
 * Returns a canonical positive PostgreSQL bigint ID, or null for invalid input.
 * Numeric inputs must be safe integers; string inputs are never coerced.
 */
export function parsePositiveBigIntId(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    value = String(value);
  }
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;

  try {
    const parsed = BigInt(value);
    return parsed <= MAX_POSTGRES_BIGINT ? parsed.toString() : null;
  } catch {
    return null;
  }
}
