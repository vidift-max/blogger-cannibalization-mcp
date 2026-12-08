function normalizePageUrl(value) {
  try {
    const url = new URL(String(value || ''));
    url.hash = '';
    url.pathname = url.pathname.replace(/\\/+$/, '') || '/';
    return url.toString().replace(/\\/$/, url.pathname === '/' ? '/' : '');
  } catch {
    return String(value || '').trim();
  }
}

/**
 * Prevent a cached page row from being used when Blogger returns a different
 * page identity. IDs are authoritative; title and URL catch stale/misbound
 * catalog metadata before HTML is exposed to the editor.
 */
export function validateLivePageIdentity(catalogPage, livePage) {
  if (!catalogPage || !livePage || typeof livePage.content !== 'string') {
    return { matches: false, reason: 'live_page_unavailable' };
  }
  if (String(catalogPage.blogger_page_id || '') !== String(livePage.id || '')) {
    return { matches: false, reason: 'page_id_mismatch' };
  }
  if (String(catalogPage.title || '').trim() !== String(livePage.title || '').trim()) {
    return { matches: false, reason: 'page_title_mismatch' };
  }
  if (normalizePageUrl(catalogPage.url) !== normalizePageUrl(livePage.url)) {
    return { matches: false, reason: 'page_url_mismatch' };
  }
  return { matches: true, reason: 'identity_verified' };
}
