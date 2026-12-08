function pagePath(value) {
  try { return new URL(String(value || '')).pathname || '/'; }
  catch { return ''; }
}

/**
 * Metadata identity (Blogger ID/title/URL) is necessary but not sufficient:
 * a misbound Blogger payload can still contain another page's HTML.
 * This guard intentionally detects only a strong, known HOME-page signature.
 */
export function validatePageContentIdentity(catalogPage, livePage) {
  if (!catalogPage || !livePage || typeof livePage.content !== 'string') {
    return { matches: false, reason: 'live_page_content_unavailable' };
  }

  const path = pagePath(catalogPage.url);
  const html = livePage.content;
  const normalizedText = html
    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style\\b[^>]*>[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\\s+/g, ' ')
    .trim()
    .toLowerCase();

  const hasHomeWrapper = /class\\s*=\\s*["'][^"']*\\bstf-home\\b/i.test(html);
  const hasHomeTopbar = /class\\s*=\\s*["'][^"']*\\bstf-topbar\\b/i.test(html);
  const hasHomeHeadline = normalizedText.includes('smarter financial decisions start with better data.');
  const isStaticPageUrl = /^\\/p\\//i.test(path);

  if (isStaticPageUrl && hasHomeWrapper && hasHomeTopbar && hasHomeHeadline) {
    return {
      matches: false,
      reason: 'page_content_looks_like_homepage',
      message: 'O Blogger retornou o HTML da página inicial para uma página estática. O conteúdo foi bloqueado, mesmo com ID, título e URL correspondentes.'
    };
  }

  return { matches: true, reason: 'content_identity_verified' };
}
