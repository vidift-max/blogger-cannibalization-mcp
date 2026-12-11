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


test('editorial media UI keeps Hero and inline upload controls independent and fail-closed', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /id="heroImageFile"/);
  assert.match(html, /id="heroImageAlt"/);
  assert.match(html, /id="inlineImageFile"/);
  assert.match(html, /id="inlineImageAlt"/);
  assert.match(html, /id="uploadHeroImage"[^>]*disabled/);
  assert.match(html, /id="uploadInlineImage"[^>]*disabled/);
  assert.match(html, /id="mediaReadinessStatus"/);
  assert.match(script, /\/api\/editorial\/media\/readiness/);
  assert.match(script, /checks\.imageDecoder === true/);
  assert.match(script, /checks\.uploadEndpoint === true/);
  assert.match(script, /file\.size > 10 \* 1024 \* 1024/);
  assert.match(script, /image\/jpeg/);
  assert.match(script, /image\/png/);
  assert.match(script, /image\/webp/);
  assert.match(script, /controls\.forEach\(id => \{ if \(\$\(id\)\) \$\(id\)\.disabled = !ready; \}\)/);
});
