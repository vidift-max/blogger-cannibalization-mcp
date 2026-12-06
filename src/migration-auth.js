/**
 * PostgreSQL BIGINT values are returned as strings by node-postgres unless a
 * custom int8 parser is installed. Normalize both IDs before authorization.
 */
export function isMigrationAuthorized(userId, configuredUserId) {
  const actual = Number(userId);
  const expected = Number(configuredUserId);
  return Number.isSafeInteger(actual) && actual > 0 &&
    Number.isSafeInteger(expected) && expected > 0 &&
    actual === expected;
}
