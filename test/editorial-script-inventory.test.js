import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExistingResourceInventory } from '../src/editorial-script-inventory.js';

test('inventories inline and external scripts without returning source code or full URLs', () => {
  const result = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: true,
    themeXml: '<html><script src="https://cdn.example.com/widget.js?secret=1"></script><script>window.safeFeature = true;</script></html>',
    documents: [{
      url: 'https://blog.example.com/post',
      content_html: '<p>Text</p><script src="/assets/tool.js"></script><img src="https://cdn.example.com/a.gif">'
    }]
  });
  assert.equal(result.complete, true);
  assert.equal(result.script_count, 3);
  assert.equal(result.external_script_count, 2);
  assert.equal(result.inline_script_count, 1);
  assert.deepEqual(result.external_script_hosts.sort(), ['blog.example.com', 'cdn.example.com']);
  assert.equal(result.animated_gif_references, 1);
  assert.equal('code' in result, false);
  assert.equal(JSON.stringify(result).includes('window.safeFeature'), false);
  assert.equal(JSON.stringify(result).includes('secret=1'), false);
});

test('inventory fails closed when theme snapshot or document HTML is missing', () => {
  const noTheme = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: false,
    themeXml: null,
    documents: [{ content_html: '<p>ok</p>' }]
  });
  assert.equal(noTheme.complete, false);
  assert.equal(noTheme.available, false);
  const missingHtml = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: true,
    themeXml: '<html></html>',
    documents: [{ content_text: 'plain text only' }]
  });
  assert.equal(missingHtml.document_html_complete, false);
  assert.equal(missingHtml.complete, false);
});

test('counts unsafe inline event attributes and javascript URLs for review', () => {
  const result = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: true,
    themeXml: '<html><script>ok()</script></html>',
    documents: [{
      content_html: '<button onclick="run()">Go</button><a href="javascript:run()">bad</a>'
    }]
  });
  assert.equal(result.inline_event_attribute_count, 1);
  assert.equal(result.javascript_url_count, 1);
});

test('incomplete script markup and oversized theme XML block JavaScript readiness', () => {
  const unclosed = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: true,
    themeXml: '<html></html>',
    documents: [{ content_html: '<script src="https://cdn.example.com/incomplete.js">' }]
  });
  assert.equal(unclosed.script_markup_complete, false);
  assert.equal(unclosed.complete, false);
  const oversizedTheme = buildExistingResourceInventory({
    catalogComplete: true,
    themeAvailable: true,
    themeXml: '<html>' + 'x'.repeat(5_000_001) + '</html>',
    documents: [{ content_html: '<p>Complete document</p>' }]
  });
  assert.equal(oversizedTheme.theme_scanned, false);
  assert.equal(oversizedTheme.complete, false);
});
