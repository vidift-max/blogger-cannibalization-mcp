const MAX_CSS_LENGTH = 100000;
const MAX_JS_LENGTH = 100000;
const MAX_TOKENS = 200;

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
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
  else if (/<\/?script\b|\beval\s*\(|\bnew\s+Function\b|\bimport\s*\(|\bimportScripts\s*\(|document\.cookie/i.test(js)) errors.push('unsafe_global_js');
  if (input.design_tokens !== undefined && (!input.design_tokens || typeof input.design_tokens !== 'object' || Array.isArray(input.design_tokens))) errors.push('invalid_design_tokens');
  if (Object.keys(tokens).length > MAX_TOKENS) errors.push('too_many_design_tokens');
  if (Object.entries(tokens).some(([key, value]) => !/^[a-z][a-z0-9_-]{0,63}$/i.test(key) || !(typeof value === 'string' || typeof value === 'number') || String(value).length > 200)) errors.push('invalid_design_tokens');
  return { valid: errors.length === 0, errors, assets: errors.length ? null : { css, js, design_tokens: Object.fromEntries(Object.entries(tokens).map(([key, value]) => [key, typeof value === 'number' ? value : cleanText(value, 200)])) } };
}
