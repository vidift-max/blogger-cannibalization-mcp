export function normalizeGa4Url(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const hostName = url.hostname.toLowerCase();
    let pagePath = url.pathname || '/';
    if (pagePath.length > 1) pagePath = pagePath.replace(/\/+$/, '');
    return { hostName, pagePath };
  } catch {
    return null;
  }
}

export function ga4PageviewKey(hostName, pagePath) {
  let normalizedPath = String(pagePath || '/');
  if (normalizedPath.length > 1) normalizedPath = normalizedPath.replace(/\/+$/, '');
  return `${String(hostName || '').toLowerCase()}\n${normalizedPath}`;
}

export function mapGa4PageviewRows(rows = []) {
  const result = new Map();
  for (const row of rows) {
    const hostName = row.dimensionValues?.[0]?.value;
    const pagePath = row.dimensionValues?.[1]?.value;
    const rawCount = row.metricValues?.[0]?.value;
    if (typeof hostName !== 'string' || typeof pagePath !== 'string') continue;
    const count = Number(rawCount);
    if (!Number.isSafeInteger(count) || count < 0) continue;
    result.set(ga4PageviewKey(hostName, pagePath), count);
  }
  return result;
}

export function pageviewCountForUrl(url, counts) {
  const normalized = normalizeGa4Url(url);
  if (!normalized || !(counts instanceof Map)) return null;
  const key = ga4PageviewKey(normalized.hostName, normalized.pagePath);
  return counts.has(key) ? counts.get(key) : null;
}

