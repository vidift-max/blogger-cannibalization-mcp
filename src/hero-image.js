const IMAGE_ATTRIBUTES = ['data-src', 'data-original', 'data-lazy-src', 'src'];

function decodeAttribute(value) {
  return String(value || '').replace(/&amp;/gi, '&').replace(/&#0*38;/gi, '&').trim();
}

function readAttributes(tag) {
  const attributes = {};
  const pattern = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match;
  while ((match = pattern.exec(tag))) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function normalizeImageUrl(value) {
  const candidate = decodeAttribute(value);
  if (!candidate || candidate.startsWith('data:') || candidate.startsWith('blob:')) return null;
  const normalized = candidate.startsWith('//') ? 'https:' + candidate : candidate;
  try {
    const url = new URL(normalized);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Returns the first usable HTTPS image in Blogger's stored content HTML.
 * The content is only inspected; it is never modified or sent back to Blogger.
 */
export function extractHeroImageUrl(contentHtml = '') {
  const html = typeof contentHtml === 'string' ? contentHtml : '';
  const images = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of images) {
    const attributes = readAttributes(tag);
    for (const name of IMAGE_ATTRIBUTES) {
      const url = normalizeImageUrl(attributes[name]);
      if (url) return url;
    }
    const srcset = attributes.srcset || attributes['data-srcset'];
    if (srcset) {
      const firstCandidate = srcset.split(',')[0].trim().split(/\s+/)[0];
      const url = normalizeImageUrl(firstCandidate);
      if (url) return url;
    }
  }
  return null;
}
