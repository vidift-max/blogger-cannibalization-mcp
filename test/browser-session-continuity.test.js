import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexHtml = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const workspaceJs = await readFile(new URL('../public/blogger-workspace.js', import.meta.url), 'utf8');

test('main app API requests keep the platform session in the same browser context', () => {
  assert.match(indexHtml, /credentials:\s*'same-origin'/);
  assert.match(indexHtml, /cache:\s*'no-store'/);
});

test('login screen explains that Chrome and an in-app browser do not share sessions', () => {
  assert.match(indexHtml, /authStatus/);
  assert.match(indexHtml, /continue usando a plataforma no próprio Chrome/i);
  assert.match(indexHtml, /sessões separadas/i);
});

test('internal Blogger workspace gives actionable guidance when its platform session is missing', () => {
  assert.match(workspaceJs, /sessões de navegadores diferentes não são compartilhadas/i);
  assert.match(workspaceJs, /credentials:\s*'same-origin'/);
  assert.match(workspaceJs, /cache:\s*'no-store'/);
});

test('Android users can reopen the platform in Chrome before authenticating', () => {
  assert.match(indexHtml, /openPlatformInChrome/);
  assert.match(indexHtml, /intent:\/\//);
  assert.match(indexHtml, /package=com\.android\.chrome/);
  assert.match(indexHtml, /S\.browser_fallback_url/);
  assert.match(indexHtml, /!\/Android\/i\.test\(navigator\.userAgent\)/);
});
