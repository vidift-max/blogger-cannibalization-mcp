import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../db/migrations/038_guided_layout_capture_vault.sql', import.meta.url), 'utf8');
const library = await readFile(new URL('../public/theme-guided-capture-library.js', import.meta.url), 'utf8');
const capture = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');

test('central capture APIs are authenticated and writes require CSRF', () => {
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures\/readiness', currentUser/);
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures', currentUser/);
  assert.match(routes, /editorialMediaRouter\.post\('\/guided-captures', currentUser, requireCsrf/);
  assert.match(routes, /editorialMediaRouter\.put\('\/guided-captures\/progress', currentUser, requireCsrf/);
  assert.match(routes, /editorialMediaRouter\.delete\('\/guided-captures\/:captureId', currentUser, requireCsrf/);
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures\/:captureId\/content', currentUser/);
});

test('central screenshots are private objects with tenant and selected-blog ownership', () => {
  assert.match(migration, /guided_layout_captures/);
  assert.match(migration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(routes, /getEditorialPrivateCaptureStorageConfig/);
  assert.match(routes, /private, no-store/);
  assert.match(routes, /selectedCaptureBlog\(req\.user\.id, blogId\)/);
  assert.doesNotMatch(migration, /public_url/);
});

test('server enforces screenshot format, size, dimensions, mission count and account quotas', () => {
  assert.match(routes, /CAPTURE_MAX_BYTES = 5 \* 1024 \* 1024/);
  assert.match(routes, /CAPTURE_MAX_PER_BLOG = 100/);
  assert.match(routes, /CAPTURE_MAX_BLOG_BYTES = 100 \* 1024 \* 1024/);
  assert.match(routes, /CAPTURE_MAX_USER_BYTES = 500 \* 1024 \* 1024/);
  assert.match(routes, /image\.mimeType !== 'image\/webp'/);
  assert.match(routes, /missionCount/);
});

test('central upload requires explicit user confirmation and preserves local copies', () => {
  assert.match(html, /Enviar capturas aprovadas para a galeria central/);
  assert.match(library, /window\.confirm\('Enviar '/);
  assert.match(library, /As cópias locais não foram apagadas/);
  assert.match(library, /private/);
});

test('cross-device resume uses the same XML fingerprint and private central progress', () => {
  assert.match(capture, /guided-captures\/readiness/);
  assert.match(capture, /guided-captures\?blogId=/);
  assert.match(capture, /architecture_fingerprint === architectureKey/);
  assert.match(capture, /item\.evidence/);
  assert.match(migration, /guided_layout_mission_progress/);
});

test('server does not mistake capture-order conflicts for duplicate-image retries', () => {
  assert.match(routes, /guided_layout_captures_no_duplicate_hash/);
  assert.match(routes, /guided_capture_duplicate/);
  assert.match(routes, /guided_layout_captures_mission_order_unique/);
  assert.match(routes, /guided_capture_order_conflict/);
  assert.match(library, /if \(!\/duplicate\/i\.test\(error\.message\)\) throw error/);
});
