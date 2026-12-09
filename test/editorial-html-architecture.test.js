import test from 'node:test';
import assert from 'node:assert/strict';
import { extractEditorialArchitecture, formatEditorialArchitectureOutline } from '../src/editorial-html-architecture.js';

test('extracts semantic structure and components without editorial text or source attributes', () => {
  const result = extractEditorialArchitecture({
    contentType: 'article',
    html: '<article class="post-layout"><header><h1>Private headline</h1><p>Unique intro text</p></header><nav class="table-of-contents"><a href="https://secret.example">Contents</a></nav><section class="content-grid"><div class="feature-card"><h2>Secret heading</h2><img src="https://secret.example/photo.jpg" alt="Private alt"></div></section><script>secret()</script></article>'
  });
  const json = JSON.stringify(result);
  assert.equal(result.content_type, 'article');
  assert.equal(result.source_html_stored, false);
  assert.equal(result.inventory.has_navigation, true);
  assert.ok(result.inventory.detected_components.includes('feature-card'));
  assert.match(json, /article/);
  assert.doesNotMatch(json, /Private headline|Unique intro text|Secret heading|secret\.example|photo\.jpg|Private alt|secret\(\)/);
});

test('rejects empty, oversized and excessively complex input', () => {
  assert.throws(() => extractEditorialArchitecture({ html: '  ' }), /html_template_required/);
  assert.throws(() => extractEditorialArchitecture({ html: 'x'.repeat(1_000_001) }), /html_template_too_large/);
  assert.throws(() => extractEditorialArchitecture({ html: '<div>'.repeat(45) + '</div>'.repeat(45) }), /html_template_too_deep/);
});

test('supports page and shared architecture scopes and ignores executable or unsupported markup', () => {
  const page = extractEditorialArchitecture({ contentType: 'page', html: '<main><h1>Title</h1><form><input></form><iframe src="https://bad.test"></iframe><table><tr><th scope="col">Name</th></tr></table></main>' });
  assert.equal(page.content_type, 'page');
  assert.equal(page.inventory.has_tables, true);
  const both = extractEditorialArchitecture({ contentType: 'both', html: '<article><h1>A</h1></article>' });
  assert.equal(both.content_type, 'both');
});

test('formats a compact structure-only outline for Claude without source copy', () => {
  const architecture = extractEditorialArchitecture({ html: '<article class="post"><header><h1>Private title</h1></header><section class="feature-card"><p>Secret copy</p></section></article>' });
  const outline = formatEditorialArchitectureOutline(architecture.structure);
  assert.match(outline, /article\.post/);
  assert.match(outline, /section\.feature-card/);
  assert.doesNotMatch(outline, /Private title|Secret copy/);
});
