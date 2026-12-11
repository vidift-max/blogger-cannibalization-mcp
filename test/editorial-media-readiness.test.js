import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('media readiness is authenticated, private, and reports every missing prerequisite without exposing secrets', async () => {
  const source = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
  assert.match(source, /user_sessions/);
  assert.match(source, /expires_at>now\(\)/);
  assert.match(source, /Cache-Control', 'no-store, private'/);
  assert.match(source, /editorial_media_assets/);
  assert.match(source, /imageDecoder: false/);
  assert.match(source, /uploadEndpoint: false/);
  assert.doesNotMatch(source, /secretAccessKey|accessKeyId|process\.env/);
});

test('media readiness route is mounted before the general API router', async () => {
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ editorialMediaRouter \} from '\.\/editorial-media-routes\.js'/);
  assert.ok(source.indexOf("app.use('/api/editorial/media'") < source.indexOf("app.use('/api', router)"));
});
