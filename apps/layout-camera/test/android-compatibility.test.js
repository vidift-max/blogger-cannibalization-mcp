import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('Android layout declares touch and TV remote affordances', async () => {
  const css = await readFile(new URL('src/style.css', root), 'utf8');
  assert.match(css, /@media\s*\(min-width:\s*700px\)\s*and\s*\(pointer:\s*coarse\)/);
  assert.match(css, /button:focus, button:focus-visible/);
  assert.match(css, /min-height:\s*52px/);
});

test('viewport uses safe display insets on Android', async () => {
  const html = await readFile(new URL('index.html', root), 'utf8');
  assert.match(html, /viewport-fit=cover/);
});

test('Android instructions name Chrome and disclose native capture blockers', async () => {
  const guide = await readFile(new URL('INSTALL-ANDROID.md', root), 'utf8');
  assert.match(guide, /Google Chrome no celular Android/);
  assert.match(guide, /Android TV X Plus/);
  assert.match(guide, /MediaProjection/);
  assert.match(guide, /não instala a extensão Chromium Manifest V3/);
});
