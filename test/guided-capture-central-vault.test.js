import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
const deleteRoute = await readFile(new URL('../src/guided-capture-delete-route.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../db/migrations/038_guided_layout_capture_vault.sql', import.meta.url), 'utf8');
const uncappedMigration = await readFile(new URL('../db/migrations/042_remove_per_mission_capture_ceiling.sql', import.meta.url), 'utf8');
const library = await readFile(new URL('../public/theme-guided-capture-library.js', import.meta.url), 'utf8');
const capture = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');

test('central capture APIs are authenticated and writes require CSRF', () => {
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures\/readiness', currentUser/);
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures', currentUser/);
  assert.match(routes, /editorialMediaRouter\.post\('\/guided-captures', authenticateGuidedCaptureUpload/);
  assert.match(routes, /return currentUser\(req, res, \(\) => requireCsrf\(req, res, next\)\)/);
  assert.match(routes, /editorialMediaRouter\.put\('\/guided-captures\/progress', currentUser, requireCsrf/);
  assert.match(routes, /registerGuidedCaptureDeleteRoute\(editorialMediaRouter/);
  assert.match(deleteRoute, /router\.delete\('\/guided-captures\/:captureId', currentUser, requireCsrf/);
  assert.match(routes, /editorialMediaRouter\.get\('\/guided-captures\/:captureId\/content', currentUser/);
});

test('central gallery exposes deletion tombstones so interrupted cleanup can be retried', () => {
  assert.match(routes, /status IN \('ready','deleting'\)/);
  assert.match(routes, /capture_run_id,status/);
  assert.match(library, /pendingCaptures = runCaptures\.filter\(item => item\.status === 'deleting'\)/);
  assert.match(library, /Tentar concluir exclusão pendente/);
  assert.match(library, /A captura não é apresentada como excluída/);
  assert.match(library, /retryPendingCentralDelete/);
});

test('central screenshots are private objects with tenant and selected-blog ownership', () => {
  assert.match(migration, /guided_layout_captures/);
  assert.match(migration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(routes, /getEditorialPrivateCaptureStorageConfig/);
  assert.match(routes, /private, no-store/);
  assert.match(routes, /selectedCaptureBlog\(req\.user\.id, blogId\)/);
  assert.doesNotMatch(migration, /public_url/);
});

test('server enforces screenshot format, size, dimensions and general account quotas without per-mission cap', () => {
  assert.match(routes, /CAPTURE_MAX_BYTES = 5 \* 1024 \* 1024/);
  assert.match(routes, /CAPTURE_MAX_PER_BLOG = 100/);
  assert.match(routes, /CAPTURE_MAX_BLOG_BYTES = 100 \* 1024 \* 1024/);
  assert.match(routes, /CAPTURE_MAX_USER_BYTES = 500 \* 1024 \* 1024/);
  assert.match(routes, /image\.mimeType !== 'image\/webp'/);
  assert.doesNotMatch(routes, /missionCount\s*>=\s*6/);
  assert.doesNotMatch(routes, /GUIDED_CAPTURE_MISSION_LIMIT/);
  assert.match(uncappedMigration, /guided_layout_captures_capture_order_check/);
  assert.match(uncappedMigration, /guided_layout_capture_reservations_capture_order_check/);
  assert.match(uncappedMigration, /CHECK \(capture_order > 0\)/);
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


test('central capture multipart parser accepts all seven metadata fields and full evidence JSON', () => {
  assert.match(routes, /const MAX_MULTIPART_FIELDS = 7/);
  assert.match(routes, /const MAX_MULTIPART_FIELD_BYTES = 64 \* 1024/);
  assert.match(routes, /fields: MAX_MULTIPART_FIELDS, fieldSize: MAX_MULTIPART_FIELD_BYTES/);
  const appendedFields = ['blogId', 'captureRunId', 'missionId', 'missionTitle', 'order', 'architectureFingerprint', 'evidence'];
  assert.equal(appendedFields.length, 7);
  for (const field of appendedFields) {
    assert.match(library, new RegExp("form\\.append\\('" + field + "'"));
  }
});


test('central mission completion requires non-empty visual evidence and a matching uploaded capture', () => {
  assert.match(routes, /!evidence \|\| !Object\.keys\(evidence\)\.length/);
  assert.match(routes, /EXISTS \(SELECT 1 FROM guided_layout_captures c[\s\S]*architecture_fingerprint=\$5 AND c\.status='ready'/);
  assert.match(routes, /guided_capture_progress_requires_active_run_evidence/);
});


test('guided capture reports whether restored progress came from this browser or the private central gallery', () => {
  assert.match(capture, /recoveredLocalProgress/);
  assert.match(capture, /recoveredCentralProgress/);
  assert.match(capture, /Progresso recuperado da galeria central privada/);
  assert.match(capture, /Progresso recuperado deste navegador/);
  assert.match(capture, /Arquivo do tema analisado:[\s\S]*recoveryNote/);
});


test('guided captures have no six-image per-mission ceiling; only the general blog storage quota bounds order', () => {
  assert.match(routes, /CAPTURE_MAX_PER_BLOG = 100/);
  assert.match(routes, /order > CAPTURE_MAX_PER_BLOG/);
  assert.doesNotMatch(routes, /order > 6/);
  assert.doesNotMatch(routes, /missionCount\s*>=\s*6/);
  assert.doesNotMatch(routes, /GUIDED_CAPTURE_MISSION_LIMIT/);
});


test('companion vision validation is token-scoped, mission-bound, cached until new evidence, and fail-closed without a key', async () => {
  const migration = await readFile(new URL('../db/migrations/045_layout_camera_vision_validations.sql', import.meta.url), 'utf8');
  assert.match(routes, /import \{ validateLayoutMissionCaptures \} from '\.\/layout-camera-vision\.js'/);
  assert.match(routes, /post\('\/guided-captures\/companion-validation', authenticateGuidedCaptureToken/);
  assert.match(routes, /process\.env\.OPENAI_API_KEY/);
  assert.match(routes, /guided_capture_vision_not_configured/);
  assert.match(routes, /guided_layout_capture_mission_validations/);
  assert.match(routes, /cached\.rowCount/);
  assert.match(routes, /DELETE FROM guided_layout_capture_mission_validations/);
  assert.match(routes, /validation\.passed \? 'approved' : 'needs_more_captures'/);
  assert.match(routes, /jsonb_array_length\(\$4::jsonb\)/);
  assert.match(migration, /FOREIGN KEY \(capture_run_id, user_id, blog_id\)/);
  assert.match(migration, /CHECK \(status IN \('approved', 'needs_more_captures'\)\)/);
});



test('companion vision validation is token-scoped, mission-bound, cached until new evidence, and fail-closed without a key', async () => {
  const migration = await readFile(new URL('../db/migrations/045_layout_camera_vision_validations.sql', import.meta.url), 'utf8');
  assert.match(routes, /import \{ validateLayoutMissionCaptures \} from '\.\/layout-camera-vision\.js'/);
  assert.match(routes, /post\('\/guided-captures\/companion-validation', authenticateGuidedCaptureToken/);
  assert.match(routes, /process\.env\.OPENAI_API_KEY/);
  assert.match(routes, /guided_capture_vision_not_configured/);
  assert.match(routes, /guided_layout_capture_mission_validations/);
  assert.match(routes, /cached\.rowCount/);
  assert.match(routes, /DELETE FROM guided_layout_capture_mission_validations/);
  assert.match(routes, /validation\.passed \? 'approved' : 'needs_more_captures'/);
  assert.match(routes, /jsonb_array_length\(\$4::jsonb\)/);
  assert.match(migration, /FOREIGN KEY \(capture_run_id, user_id, blog_id\)/);
  assert.match(migration, /CHECK \(status IN \('approved', 'needs_more_captures'\)\)/);
});

