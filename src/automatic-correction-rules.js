function decodeCaption(value) {
  return String(value || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeAttribute(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Deterministic, review-only HTML proposal.
 * A caption is used only when a figure contains exactly one image and one
 * non-empty figcaption. No image URL, editorial copy, or existing alt is changed.
 * The result is never published by this function.
 */
export function proposeFigureCaptionAlt(html) {
  if (typeof html !== 'string' || !html || html.length > 1000000) {
    return { changed: false, html, reason: 'invalid_html', changes: 0 };
  }
  let changes = 0;
  const proposed = html.replace(/<figure\b[^>]*>[\s\S]*?<\/figure\s*>/gi, figure => {
    const images = figure.match(/<img\b[^>]*>/gi) || [];
    const captions = [...figure.matchAll(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption\s*>/gi)];
    if (images.length !== 1 || captions.length !== 1) return figure;
    const caption = decodeCaption(captions[0][1]);
    if (!caption || caption.length < 3 || caption.length > 180) return figure;
    const image = images[0];
    if (/(?:^|\s)alt\s*=/i.test(image)) return figure;
    const replacement = image.replace(/\s*\/?>(\s*)$/, match => {
      const closing = /\/>\s*$/.test(match) ? '/>' : '>';
      return ' alt="' + escapeAttribute(caption) + '"' + closing;
    });
    if (replacement === image) return figure;
    changes++;
    return figure.replace(image, replacement);
  });
  return {
    changed: changes > 0,
    html: proposed,
    reason: changes ? 'figure_caption_used_for_missing_alt' : 'no_unambiguous_figure_caption',
    changes,
    requiresReview: changes > 0,
    published: false
  };
}
