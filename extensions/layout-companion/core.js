export function isAllowedLayoutUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' &&
      url.hostname === 'www.blogger.com' &&
      /^\/blog\/layout(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

export function safeSnapshotName(value) {
  return String(value || 'blogger-layout')
    .normalize('NFKD')
    .replace(/[\\u0300-\\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'blogger-layout';
}
