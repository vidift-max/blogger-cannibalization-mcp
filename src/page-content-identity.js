function pagePath(value) {
  try { return new URL(String(value || '')).pathname || '/'; }
  catch { return ''; }
}

export function isStaticPageHomepagePayload(page, html) {
  if (typeof html !== 'string') return false;
  const path = pagePath(page?.url);
  if (!/^\/p\//i.test(path)) return false;
  const normalizedText = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return /class\s*=\s*["'][^"']*\bstf-home\b/i.test(html)
    && /class\s*=\s*["'][^"']*\bstf-topbar\b/i.test(html)
    && normalizedText.includes('smarter financial decisions start with better data.');
}

/**
 * Metadata identity (Blogger ID/title/URL) is necessary but not sufficient.
 * Reject only a strong, known HOME-page signature for a static Blogger page.
 */
export function validatePageContentIdentity(catalogPage, livePage) {
  if (!catalogPage || !livePage || typeof livePage.content !== 'string') {
    return { matches: false, reason: 'live_page_content_unavailable' };
  }
  if (isStaticPageHomepagePayload(catalogPage, livePage.content)) {
    return {
      matches: false,
      reason: 'page_content_looks_like_homepage',
      message: 'O Blogger retornou o HTML da página inicial para uma página estática. O conteúdo foi bloqueado, mesmo com ID, título e URL correspondentes.'
    };
  }
  return { matches: true, reason: 'content_identity_verified' };
}
