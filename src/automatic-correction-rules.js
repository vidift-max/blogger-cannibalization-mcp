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
 * Uses a single explicit figure caption only when its association with one
 * image is unambiguous. Existing alt attributes are never changed.
 */
export function proposeFigureCaptionAlt(html) {
  if (typeof html !== 'string' || !html || html.length > 1000000) {
    return { changed: false, html, reason: 'invalid_html', changes: 0 };
  }
  // Treat markup embedded in comments, scripts, and styles as text. A figure-like
  // string inside JavaScript or CSS must never be rewritten as live document HTML.
  let protectedIndex = 0;
  const protectedBlocks = [];
  const protectedPattern = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;
  const masked = html.replace(protectedPattern, block => {
    const token = '\u0000SAFE_FIGURE_BLOCK_' + protectedIndex++ + '\u0000';
    protectedBlocks.push({ token, block });
    return token;
  });
  let changes = 0;
  let proposed = masked.replace(/<figure\b[^>]*>[\s\S]*?<\/figure\s*>/gi, figure => {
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
  for (const entry of protectedBlocks) {
    proposed = proposed.replace(entry.token, entry.block);
  }
  return {
    changed: changes > 0,
    html: proposed,
    reason: changes ? 'figure_caption_used_for_missing_alt' : 'no_unambiguous_figure_caption',
    changes,
    requiresReview: changes > 0,
    published: false
  };
}

/**
 * Adds the explicit noopener token only to HTTP(S) links opening a new tab.
 * It preserves all existing rel tokens and skips comments, scripts and styles.
 * This is a technical hardening proposal, not a publication action.
 */
export function proposeExternalLinkNoopener(html) {
  if (typeof html !== 'string' || !html || html.length > 1000000) {
    return { changed: false, html, reason: 'invalid_html', changes: 0 };
  }
  let changes = 0;
  let protectedIndex = 0;
  const protectedBlocks = [];
  const protectedPattern = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;
  const masked = html.replace(protectedPattern, block => {
    const token = '\u0000SAFE_BLOCK_' + protectedIndex++ + '\u0000';
    protectedBlocks.push({ token, block });
    return token;
  });
  const anchorPattern = /<a\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  let proposed = masked.replace(anchorPattern, anchor => {
    const target = anchor.match(/\btarget\s*=\s*(?:"_blank"|'_blank'|_blank(?=\s|\/?>))/i);
    const href = anchor.match(/\bhref\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*'|https?:\/\/[^\s>]+)/i);
    if (!target || !href) return anchor;
    const rel = anchor.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!rel) {
      changes++;
      return anchor.replace(/\s*\/?>(\s*)$/, match => {
        const closing = /\/>\s*$/.test(match) ? '/>' : '>';
        return ' rel="noopener"' + closing;
      });
    }
    const value = rel[1] ?? rel[2] ?? rel[3] ?? '';
    const tokens = value.split(/\s+/).filter(Boolean);
    if (tokens.some(token => token.toLowerCase() === 'noopener')) return anchor;
    const updated = [...tokens, 'noopener'].join(' ');
    changes++;
    return anchor.replace(rel[0], 'rel="' + escapeAttribute(updated) + '"');
  });
  for (const entry of protectedBlocks) {
    proposed = proposed.replace(entry.token, entry.block);
  }
  return {
    changed: changes > 0,
    html: proposed,
    reason: changes ? 'external_blank_links_hardened_with_noopener' : 'no_matching_external_blank_links',
    changes,
    requiresReview: changes > 0,
    published: false
  };
}


/**
 * Adds decoding="async" only to images without an explicit decoding mode.
 * Images marked fetchpriority="high" are preserved. This is review-only.
 */
export function proposeImageDecodingAsync(html) {
  if (typeof html !== 'string' || !html || html.length > 1000000) {
    return { changed: false, html, reason: 'invalid_html', changes: 0 };
  }
  let changes = 0;
  let protectedIndex = 0;
  const protectedBlocks = [];
  const protectedPattern = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;
  const masked = html.replace(protectedPattern, block => {
    const token = '\u0000SAFE_IMAGE_BLOCK_' + protectedIndex++ + '\u0000';
    protectedBlocks.push({ token, block });
    return token;
  });
  const imagePattern = /<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  let proposed = masked.replace(imagePattern, image => {
    if (/\bdecoding\s*=/i.test(image) || /\bfetchpriority\s*=\s*(?:"high"|'high'|high(?=\s|\/>|>))/i.test(image)) return image;
    changes++;
    return image.replace(/\s*\/?>$/, closing => ' decoding="async"' + closing);
  });
  for (const entry of protectedBlocks) proposed = proposed.replace(entry.token, entry.block);
  return {
    changed: changes > 0,
    html: proposed,
    reason: changes ? 'image_decoding_async_added' : 'no_safe_image_decoding_candidate',
    changes,
    requiresReview: changes > 0,
    published: false
  };
}

/**
 * Combines deterministic article rules. Results are review-only and never
 * publish content. Each rule is independently conservative and reversible.
 */
export function proposeArticleCorrections(html) {
  const alt = proposeFigureCaptionAlt(html);
  if (alt.reason === 'invalid_html') return alt;
  const links = proposeExternalLinkNoopener(alt.html);
  const images = proposeImageDecodingAsync(links.html);
  const rules = [];
  if (alt.changed) rules.push(alt.reason);
  if (links.changed) rules.push(links.reason);
  if (images.changed) rules.push(images.reason);
  return {
    changed: rules.length > 0,
    html: images.html,
    reason: rules.length ? rules.join(',') : 'no_safe_rule_match',
    changes: alt.changes + links.changes + images.changes,
    rules,
    requiresReview: rules.length > 0,
    published: false
  };
}

/**
 * Reports exactly which conservative rules matched. This is diagnostic only:
 * it never changes HTML and deliberately does not infer missing alt text.
 */
export function inspectAutomaticCorrectionCandidates(html) {
  if (typeof html !== 'string' || !html || html.length > 1000000) {
    return {
      valid: false,
      diagnostics: [{
        id: 'input',
        status: 'blocked',
        matches: 0,
        message: 'HTML vazio, inválido ou maior que 1 MB; nenhuma regra foi executada.'
      }]
    };
  }
  const alt = proposeFigureCaptionAlt(html);
  const links = proposeExternalLinkNoopener(alt.changed ? alt.html : html);
  const images = proposeImageDecodingAsync(links.changed ? links.html : (alt.changed ? alt.html : html));
  return {
    valid: true,
    diagnostics: [
      {
        id: 'figure_caption_alt',
        status: alt.changed ? 'match' : 'no_match',
        matches: alt.changes,
        message: alt.changed
          ? 'Legenda explícita associada a uma única imagem; pode gerar alt para revisão.'
          : 'Nenhuma figura reuniu exatamente uma imagem, uma legenda textual válida e ausência total do atributo alt. Alt existente, inclusive vazio, foi preservado.'
      },
      {
        id: 'image_decoding_async',
        status: images.changed ? 'match' : 'no_match',
        matches: images.changes,
        message: images.changed
          ? 'Imagens sem modo de decodificação explícito encontradas; decoding=async pode ser revisado.'
          : 'Nenhuma imagem sem modo de decodificação seguro foi encontrada.'
      },
      {
        id: 'external_blank_noopener',
        status: links.changed ? 'match' : 'no_match',
        matches: links.changes,
        message: links.changed
          ? 'Links HTTP(S) com target="_blank" sem noopener encontrados.'
          : 'Nenhum link HTTP(S) com target="_blank" sem noopener foi encontrado fora de comentários, scripts e estilos.'
      }
    ],
    totalMatches: alt.changes + links.changes + images.changes
  };
}
