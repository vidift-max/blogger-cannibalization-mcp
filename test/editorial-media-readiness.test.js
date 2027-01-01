import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('media readiness is authenticated, private, and reports every missing prerequisite without exposing secrets', async () => {
  const source = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
  assert.match(source, /user_sessions/);
  assert.match(source, /expires_at>now\(\)/);
  assert.match(source, /Cache-Control', 'no-store, private'/);
  assert.match(source, /editorial_media_assets/);
  assert.match(source, /slot_confirmation_ready/);
  assert.match(source, /migration_029_not_applied/);
  assert.match(source, /imageDecoder,/);
  assert.match(source, /uploadEndpoint: true/);
  assert.match(source, /editorial_image_decoder_unavailable/);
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
  assert.match(script, /const uploadControls = \['uploadHeroImage', 'uploadInlineImage'\]/);
  assert.match(script, /uploadControls\.forEach\(id => \{ if \(\$\(id\)\) \$\(id\)\.disabled = !ready; \}\)/);
  assert.match(script, /Local file selection and ALT editing stay available/);
  assert.doesNotMatch(script, /controls\.forEach\(id => \{ if \(\$\(id\)\) \$\(id\)\.disabled = !ready; \}\)/);
});


test('media upload endpoint validates authenticated selected-blog ownership, bytes, and durable storage', async () => {
  const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
  const storage = await readFile(new URL('../src/editorial-media-storage.js', import.meta.url), 'utf8');
  assert.match(routes, /currentUser, requireCsrf, parseMediaUpload/);
  assert.match(routes, /multer\.memoryStorage\(\)/);
  assert.match(routes, /fileSize: MAX_BYTES/);
  assert.match(routes, /sniffImageMime/);
  assert.match(routes, /limitInputPixels: MAX_PIXELS/);
  assert.match(routes, /editorial_selected_blogs/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3/);
  assert.match(routes, /putEditorialMediaObject/);
  assert.match(routes, /deleteEditorialMediaObject/);
  assert.match(routes, /slot_confirmed/);
  assert.match(storage, /export async function deleteEditorialMediaObject/);
  assert.doesNotMatch(routes, /req\.body\?\.userId|req\.body\?\.user_id/);
});

test('media export rebuilds the saved draft with only its latest confirmed per-slot assets', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/029_editorial_media_slot_confirmation.sql', import.meta.url), 'utf8');
  assert.match(routes, /SELECT DISTINCT ON \(slot\)/);
  assert.match(routes, /draft_id=\$3 AND status='ready'/);
  assert.match(routes, /slotConfirmed: media\.slot_confirmed === true/);
  assert.match(routes, /buildEditorialDraft\(draft\.content_json, \{ architecture, mediaAssets \}\)/);
  assert.match(routes, /editorial_media_slot_not_resolved/);
  assert.match(migration, /slot_confirmed BOOLEAN NOT NULL DEFAULT FALSE/);
});

test('image upload UI requires a saved draft and explicit inline slot confirmation', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /id="inlineImageSlotConfirmed"/);
  assert.match(script, /Salve primeiro o rascunho privado/);
  assert.match(script, /inlineImageSlotConfirmed.*checked/);
  assert.match(script, /\/api\/editorial\/media\/upload/);
  assert.match(script, /form\.append\('draftId', currentDraftId\)/);
  const selectionInvalidation = script.slice(script.indexOf('function invalidateEditorialSelectionState'), script.indexOf("$('chatgptResearchResult').addEventListener"));
  assert.match(selectionInvalidation, /currentDraftId = null/);
  assert.doesNotMatch(selectionInvalidation, /if \(!hasGeneratedState\) return/);
  assert.match(script, /form\.append\('slotConfirmed'/);
  assert.match(script, /Imagem armazenada e vinculada ao rascunho/);
});


test('media upload sanitizes image metadata and requires a saved draft attachment', async () => {
  const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
  assert.match(routes, /image\.webp\(\{ quality: 86, effort: 4, alphaQuality: 90 \}\)\.toBuffer/);
  assert.match(routes, /mimeType: 'image\/webp'/);
  assert.match(routes, /metadata\.pages && metadata\.pages > 1/);
  assert.match(routes, /editorial_image_animation_not_supported/);
  assert.match(routes, /editorial_media_draft_required/);
  assert.match(routes, /body: image\.buffer/);
  assert.match(routes, /image\.byteSize, image\.width, image\.height/);
});


test('media asset deletion is owner- and selected-blog-scoped and preserves deleting state after remote deletion', async () => {
  const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(routes, /delete\('\/assets\/:assetId', currentUser, requireCsrf/);
  assert.match(routes, /if \(!\/\^\[1-9\]\\d\*\$\/\.test\(assetId\)\)/);
  assert.doesNotMatch(routes, /if \(!\/\^\[1-9\]\\\\d\*\$\/\.test\(assetId\)\)/);
  assert.match(routes, /JOIN editorial_selected_blogs s ON s.blog_id=a.blog_id AND s.user_id=a.user_id/);
  assert.match(routes, /status='deleting'/);
  assert.match(routes, /let remoteObjectDeleted = false/);
  assert.match(routes, /remoteObjectDeleted = true/);
  assert.match(routes, /if \(asset && !remoteObjectDeleted\)/);
  assert.match(routes, /editorial_media_delete_db_reconciliation_required/);
  assert.match(routes, /deleteEditorialMediaObject\(\{ config: getEditorialMediaStorageConfig\(\), objectKey: asset\.object_key \}\)/);
  assert.match(routes, /DELETE FROM editorial_media_assets WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3/);
  assert.match(ui, /Remover imagem/);
  assert.match(ui, /method: 'DELETE'/);
});


test('Sharp dependency is pinned and lockfile generation is performed by Node 22 CI, never by hand', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const workflow = await readFile(new URL('../.github/workflows/editorial-media-dependency.yml', import.meta.url), 'utf8');
  assert.equal(packageJson.dependencies.sharp, '0.35.6');
  assert.match(workflow, /node-version: 22/);
  assert.match(workflow, /npm install --package-lock-only --ignore-scripts/);
  assert.match(workflow, /npm ci --no-audit --no-fund/);
  assert.match(workflow, /npm run check/);
  assert.match(workflow, /npm test/);
  assert.match(workflow, /git push origin HEAD:feat\/chatgpt-editorial-template-architecture/);
});


test('Sharp native decoder loads and fully decodes and re-encodes a real PNG buffer', async () => {
  const imported = await import('sharp');
  const sharp = imported.default;
  const original = await sharp({
    create: { width: 2, height: 2, channels: 4, background: { r: 20, g: 80, b: 140, alpha: 1 } }
  }).png().toBuffer();
  const decoded = await sharp(original, { failOn: 'error', limitInputPixels: 4 }).metadata();
  assert.equal(decoded.format, 'png');
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
  const sanitized = await sharp(original, { failOn: 'error', limitInputPixels: 4 })
    .rotate().png().toBuffer();
  const finalMetadata = await sharp(sanitized).metadata();
  assert.equal(finalMetadata.format, 'png');
  assert.equal(finalMetadata.width, 2);
  assert.equal(finalMetadata.height, 2);
});
