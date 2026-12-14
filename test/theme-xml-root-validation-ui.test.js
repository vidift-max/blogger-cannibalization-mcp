import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Layout stays locked until the uploaded or restored XML has a valid Blogger html root and section', async () => {
  const html = await read('../public/theme.html');
  assert.match(html, /new DOMParser\(\)\.parseFromString\(String\(raw\|\|''\),'application\/xml'\)/);
  assert.match(html, /getElementsByTagName\('parsererror'\)/);
  assert.match(html, /rootName!=='html'/);
  assert.match(html, /getElementsByTagNameNS\('\*','section'\)/);
  assert.match(html, /try\{validateThemeRoot\(source\.value\);\}/);
  assert.match(html, /try\{validateThemeRoot\(content\);\}/);
  assert.match(html, /setUnlocked\(false\)/);
  assert.doesNotMatch(html, /<\/script><\/script>/);
});
