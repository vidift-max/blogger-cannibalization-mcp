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
