import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGlobalEditorialAssets } from '../src/editorial-asset-library.js';

test('accepts one shared CSS/JS library and safe design tokens', () => {
  const result = validateGlobalEditorialAssets({
    css: '[data-editorial-root] .card { padding: 1rem; }',
    js: 'document.querySelectorAll("[data-editorial-root]").forEach(root => root.dataset.ready = "true");',
    design_tokens: { accent: '#2457a6', radius: '12px' }
  });
  assert.equal(result.valid, true);
  assert.equal(result.assets.design_tokens.accent, '#2457a6');
});

test('rejects CSS imports, global theme selectors, style tags and executable URLs', () => {
  for (const css of ['@import url(https://evil.test/a.css);', '<style>body{color:red}</style>', 'body{color:red}', 'a{background:url(javascript:alert(1))}']) {
    assert.equal(validateGlobalEditorialAssets({ css }).valid, false, css);
  }
  assert.equal(validateGlobalEditorialAssets({ css: '@media (max-width: 600px) { [data-editorial-root] .card { padding: .5rem; } }' }).valid, true);
});

test('rejects obvious dynamic JavaScript execution and script wrappers', () => {
  for (const js of ['eval("alert(1)")', 'new Function("return 1")', '<script>alert(1)</script>', 'import("https://evil.test/x.js")']) {
    assert.equal(validateGlobalEditorialAssets({ js }).valid, false, js);
  }
});

test('limits asset sizes and design token shape', () => {
  assert.deepEqual(validateGlobalEditorialAssets({ css: 'x'.repeat(100001) }).errors, ['global_css_too_large']);
  assert.equal(validateGlobalEditorialAssets({ design_tokens: { 'bad key': 'x' } }).valid, false);
});

test('accepts only bounded CSS design token values and scopes them to editorial root', async () => {
  const { renderEditorialDesignTokens } = await import('../src/editorial-asset-library.js');
  const css = renderEditorialDesignTokens({ accent: '#2457a6', radius: '12px', spacing: 1.5, font: 'system-ui' });
  assert.ok(css.startsWith('[data-editorial-root]'));
  assert.match(css, /--ed-accent:#2457a6/);
  assert.match(css, /--ed-radius:12px/);
  for (const value of ['red;body{display:none}', 'url(https://evil.test)', '12px!important', 'var(--external)']) {
    assert.equal(validateGlobalEditorialAssets({ design_tokens: { accent: value } }).valid, false, value);
  }
});


test('rejects network requests and persistent browser storage in global JavaScript', () => {
  for (const js of [
    'fetch("https://example.test")',
    'new XMLHttpRequest()',
    'new WebSocket("wss://example.test")',
    'new EventSource("https://example.test/events")',
    'navigator.sendBeacon("https://example.test", "x")',
    'localStorage.setItem("x", "y")',
    'sessionStorage.getItem("token")',
    'indexedDB.open("db")'
  ]) assert.equal(validateGlobalEditorialAssets({ js }).valid, false, js);
});


test('builds a manual Blogger handoff with HTML, shared CSS and JS kept separate', async () => {
  const { buildEditorialExportBundle } = await import('../src/editorial-asset-library.js');
  const bundle = buildEditorialExportBundle({
    draft: { content_type: 'article', title: 'Artigo', slug_suggestion: 'artigo', rendered_html: '<article>Conteúdo</article>' },
    assets: { id: '7', version_no: 3, css: '[data-editorial-root] .card { padding: 1rem; }',
      js: 'document.querySelectorAll("[data-editorial-root]").forEach(root => root.dataset.ready = "true");',
      design_tokens: { accent: '#2457a6' } }
  });
  assert.equal(bundle.html, '<article>Conteúdo</article>');
  assert.match(bundle.css, /--ed-accent:#2457a6/);
  assert.match(bundle.css, /\.card/);
  assert.match(bundle.js, /dataset\.ready/);
  assert.equal(bundle.asset_library_version_no, 3);
  assert.equal(bundle.installation.published, false);
  assert.doesNotMatch(bundle.html, /<style|<script/);
});

test('refuses unsafe pinned or legacy assets before creating an export bundle', async () => {
  const { buildEditorialExportBundle } = await import('../src/editorial-asset-library.js');
  const draft = { rendered_html: '<p>Safe</p>', custom_js: 'fetch("https://example.test")' };
  assert.throws(() => buildEditorialExportBundle({ draft }), /invalid_legacy_draft_assets/);
  assert.throws(() => buildEditorialExportBundle({
    draft: { rendered_html: '<p>Safe</p>' },
    assets: { js: 'localStorage.setItem("x","y")' }
  }), /invalid_pinned_global_assets/);
});
