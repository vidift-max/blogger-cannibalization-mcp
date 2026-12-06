/**
 * Build PostgreSQL pagination placeholders after the catalog filters.
 * The filter list contains user_id/blog_id and optionally a search term.
 */
export function catalogPaginationClause(filterParameterCount) {
  if (!Number.isInteger(filterParameterCount) || filterParameterCount < 2) {
    throw new TypeError('filterParameterCount must be an integer >= 2');
  }
  return `LIMIT $${filterParameterCount + 1} OFFSET $${filterParameterCount + 2}`;
}
