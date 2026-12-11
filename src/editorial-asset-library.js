const MAX_CSS_LENGTH = 100000;
const MAX_JS_LENGTH = 100000;
const MAX_TOKENS = 200;

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function validDesignTokenValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= 100000;
  const text = String(value ?? '').trim();
  return /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|[0-9]+(?:\\.[0-9]+)?(?:px|rem|em|%|vh|vw)?|[a-z][a-z0-9-]{0,30})$/i.test(text);
}

export function renderEditorialDesignTokens(tokens = {}) {
  const validation = validateGlobalEditorialAssets({ design_tokens: tokens });
  if (!validation.valid) throw new Error('invalid_editorial_design_tokens');
  const declarations = Object.entries(validation.assets.design_tokens)
    .map(([key, value]) => '--ed-' + key + ':' + String(value)).join(';');
  return declarations ? '[data-editorial-root]{' + declarations + '}' : '';
}

function cssRulesAreScoped(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (/@(?!media\b|supports\b|container\b)/i.test(source)) return false;
  const selectors = [...source.matchAll(/(?:^|[{}])\s*([^@{}][^{}]*)\{/g)].map(match => match[1].trim());
  return selectors.length > 0 && selectors.every(group =>
    group.split(',').every(selector => /^\[data-editorial-root\](?:\s|[.#:[>+~])/i.test(selector.trim()))
  );
}

export function validateGlobalEditorialAssets(input = {}) {
  const errors = [];
  const css = typeof input.css === 'string' ? input.css : '';
  const js = typeof input.js === 'string' ? input.js : '';
  const tokens = input.design_tokens && typeof input.design_tokens === 'object' && !Array.isArray(input.design_tokens) ? input.design_tokens : {};
  if (css.length > MAX_CSS_LENGTH) errors.push('global_css_too_large');
  else if (/<\/?style\b|@import\b|expression\s*\(|javascript:|url\s*\(/i.test(css)) errors.push('unsafe_global_css');
  else if (css.trim() && !cssRulesAreScoped(css)) errors.push('global_css_must_be_scoped_to_editorial_root');
  if (js.length > MAX_JS_LENGTH) errors.push('global_js_too_large');
  else if (/<\/?script\b|\beval\s*\(|\bnew\s+Function\b|\bimport\s*\(|\bimportScripts\s*\(|document\.cookie|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/i.test(js)) errors.push('unsafe_global_js');
  if (input.design_tokens !== undefined && (!input.design_tokens || typeof input.design_tokens !== 'object' || Array.isArray(input.design_tokens))) errors.push('invalid_design_tokens');
  if (Object.keys(tokens).length > MAX_TOKENS) errors.push('too_many_design_tokens');
  if (Object.entries(tokens).some(([key, value]) => !/^[a-z][a-z0-9_-]{0,63}$/i.test(key) || !(typeof value === 'string' || typeof value === 'number') || String(value).length > 200 || !validDesignTokenValue(value))) errors.push('invalid_design_tokens');
  return { valid: errors.length === 0, errors, assets: errors.length ? null : { css, js, design_tokens: Object.fromEntries(Object.entries(tokens).map(([key, value]) => [key, typeof value === 'number' ? value : cleanText(value, 200)])) } };
}

export function applyEditorialDraftCss(html, css, position = 'final') {
  if (typeof html !== 'string' || typeof css !== 'string') throw new Error('invalid_editorial_draft_css');
  const normalizedPosition = ['start', 'below_hero', 'final'].includes(position) ? position : 'final';
  if (!css.trim()) return { html, position: normalizedPosition };
  const validation = validateGlobalEditorialAssets({ css });
  if (!validation.valid) throw new Error('invalid_editorial_draft_css:' + validation.errors.join(','));
  const style = '<style data-editorial-draft-css>\\n' + css + '\\n</style>';
  if (normalizedPosition === 'start') return { html: style + '\\n' + html, position: normalizedPosition };
  if (normalizedPosition === 'below_hero') {
    const hero = /<figure\\b(?=[^>]*data-editorial-slot=["']hero["'])[^>]*>[\\s\\S]*?<\\/figure\\s*>/i;
    if (!hero.test(html)) throw new Error('editorial_css_below_hero_requires_hero');
    return { html: html.replace(hero, match => match + '\\n' + style), position: normalizedPosition };
  }
  return { html: html + '\\n' + style, position: normalizedPosition };
}

/**
 * Builds a manual handoff bundle for a private draft. Assets stay separate:
 * HTML belongs in the Blogger post/page editor; CSS and JS are installed once
 * in the shared theme. This function never executes code or publishes content.
 */
export function buildEditorialExportBundle({ draft, assets = null } = {}) {
  if (!draft || typeof draft !== 'object' || typeof draft.rendered_html !== 'string') {
    throw new Error('invalid_editorial_draft');
  }
  const global = validateGlobalEditorialAssets({
    css: assets?.css || '',
    js: assets?.js || '',
    design_tokens: assets?.design_tokens || {}
  });
  if (!global.valid) throw new Error('invalid_pinned_global_assets:' + global.errors.join(','));
  const legacy = validateGlobalEditorialAssets({
    css: draft.custom_css || '',
    js: draft.custom_js || '',
    design_tokens: {}
  });
  if (!legacy.valid) throw new Error('invalid_legacy_draft_assets:' + legacy.errors.join(','));
  const tokenCss = renderEditorialDesignTokens(global.assets.design_tokens);
  const css = [global.assets.css, tokenCss].filter(Boolean).join('\n');
  const positionedDraft = applyEditorialDraftCss(draft.rendered_html, legacy.assets.css, draft.custom_css_position || 'final');
  const js = [global.assets.js, legacy.assets.js].filter(Boolean).join('\n');
  return {
    content_type: draft.content_type === 'page' ? 'page' : 'article',
    title: cleanText(draft.title, 500),
    slug_suggestion: cleanText(draft.slug_suggestion, 200),
    html: positionedDraft.html,
    css,
    js,
    draft_css_position: positionedDraft.position,
    asset_library_version_id: assets?.id || null,
    asset_library_version_no: assets?.version_no || null,
    installation: {
      html: 'Cole somente o campo HTML no editor HTML da postagem ou página do Blogger.',
      css: 'Instale o CSS uma única vez no tema compartilhado do Blogger; reutilize-o nos demais artigos e páginas.',
      js: 'Instale o JavaScript uma única vez no tema compartilhado. Revise-o antes da instalação; ele não é executado por esta aplicação.',
      published: false
    }
  };
}
