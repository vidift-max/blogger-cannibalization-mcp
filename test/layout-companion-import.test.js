import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Companion exposes a user-selected JSON import without exposing the bearer token', () => {
  const html = readFileSync(new URL('../apps/layout-camera/index.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../apps/layout-camera/src/main.js', import.meta.url), 'utf8');
  const rust = readFileSync(new URL('../apps/layout-camera/src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.match(html, /id="import-observation"/);
  assert.match(html, /accept="application\/json,\.json"/);
  assert.match(js, /async function importLayoutObservation/);
  assert.match(js, /invoke\('upload_companion_observation'/);
  assert.match(js, /token: uploadToken/);
  assert.match(rust, /async fn upload_companion_observation/);
  assert.match(rust, /COMPANION_OBSERVATION_URL/);
  assert.match(rust, /authenticate|bearer_auth/);
});

test('import is blocked without an active grant and while remote inspection is paused', () => {
  const js = readFileSync(new URL('../apps/layout-camera/src/main.js', import.meta.url), 'utf8');
  const start = js.indexOf('async function importLayoutObservation');
  const end = js.indexOf('async function openBlogger', start);
  assert.ok(start >= 0 && end > start);
  const handler = js.slice(start, end);
  assert.match(handler, /!handoffReady \|\| !uploadToken \|\| !handoff/);
  assert.match(handler, /remoteControlState !== 'running'/);
  assert.match(handler, /file\.size > 96 \* 1024/);
  assert.match(handler, /arquivo original permanece no dispositivo/);
});
