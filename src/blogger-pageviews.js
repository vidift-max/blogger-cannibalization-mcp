const RANGE_KEYS = new Map([
  ['7DAYS', 'sevenDays'],
  ['30DAYS', 'thirtyDays'],
  ['all', 'allTime']
]);

export function normalizeBloggerPageViews(resource = {}) {
  const counts = {
    sevenDays: null,
    thirtyDays: null,
    allTime: null
  };

  for (const item of Array.isArray(resource?.counts) ? resource.counts : []) {
    const key = RANGE_KEYS.get(String(item?.timeRange || ''));
    if (!key) continue;
    const count = Number(item.count);
    if (Number.isSafeInteger(count) && count >= 0) {
      counts[key] = count;
    }
  }

  return counts;
}
