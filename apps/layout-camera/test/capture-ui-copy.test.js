import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('capture introduction and initial mission use plain-language instructions', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(html, /O modelo do tema mostra a estrutura técnica/);
  assert.match(html, /As capturas mostram essas áreas reais/);
  assert.match(app, /missões reais de inspeção visual/);
  assert.doesNotMatch(html, /\bXML\b/i);
  assert.doesNotMatch(app, /\bXML\b/i);
});

test('capture brand keeps the Blogger orange identity and specialist camera workspace', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(html, /Blogger SEO Inteligência/);
  assert.match(html, /Captura de Layout/);
  assert.ok(css.includes('.brand-mark') && css.includes('background: #f57c24'));
  assert.match(css, /\.viewfinder/);
  assert.match(css, /\.mission-footer/);
});

test('capture session warning state is initialized before session restoration runs', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(app.indexOf('let sessionRestoreWarning = false;') < app.indexOf('let session = restoreSession();'));
});

test('capture workspace provides a thumbnail strip for locally saved evidence', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(html, /id="capture-thumbnails"/);
  assert.match(app, /function renderCaptureThumbnails\(\)/);
  assert.match(app, /Salva no aparelho/);
  assert.match(app, /captures = records/);
  assert.match(css, /\.capture-thumbnails/);
  assert.match(css, /overflow-x: auto/);
});

test('thumbnail state refreshes after the platform confirms an image upload', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const uploadMark = app.indexOf('await markImageUploaded(capture.captureId, remoteId);');
  const refresh = app.indexOf('updateMissionUI();', uploadMark);
  assert.ok(uploadMark >= 0 && refresh > uploadMark);
});

test('capture thumbnail updates are announced with list semantics', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(html, /id="capture-thumbnails"[^>]*role="list"[^>]*aria-live="polite"/);
  assert.match(app, /tile\.setAttribute\('role', 'listitem'\)/);
});
