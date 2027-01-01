import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Layout stays locked until the uploaded or restored XML has a valid Blogger html root and section', async () => {
  const html = await read('../public/theme.html');
  assert.ok(html.indexOf('<script type="module" src="/theme-audit.js"></script>') < html.indexOf('<script type="module">'));
  assert.match(html, /new DOMParser\(\)\.parseFromString\(String\(raw\|\|''\),'application\/xml'\)/);
  assert.match(html, /getElementsByTagName\('parsererror'\)/);
  assert.match(html, /rootName!=='html'/);
  assert.match(html, /getElementsByTagNameNS\('http:\/\/www\.google\.com\/2005\/gml\/b','section'\)/);
  assert.doesNotMatch(html, /getElementsByTagNameNS\('\*','section'\)/);
  assert.match(html, /generic HTML <section> elements/);
  assert.match(html, /try\{validateThemeRoot\(source\.value\);\}/);
  assert.match(html, /try\{validateThemeRoot\(content\);\}/);
  assert.match(html, /setUnlocked\(false\)/);
  assert.doesNotMatch(html, /<\/script><\/script>/);
  assert.match(html, /id="examineTheme" class="button" type="button" disabled>Examinar meu tema/);
  assert.match(html, /id="layoutCompanionLauncher" class="step" hidden/);
  assert.match(html, /data-capture-screen/);
  assert.match(html, /blogger-theme:validated/);
  assert.doesNotMatch(html, /gadgetGuidePrevious|gadgetGuideNext|gadgetGuideIndex/);
});
