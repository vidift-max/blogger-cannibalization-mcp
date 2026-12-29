import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../db/migrations/039_guided_layout_capture_reservations.sql', import.meta.url), 'utf8');
const uncappedMigration = await readFile(new URL('../db/migrations/042_remove_per_mission_capture_ceiling.sql', import.meta.url), 'utf8');
const companionMigration = await readFile(new URL('../db/migrations/043_layout_camera_companion_upload_tokens.sql', import.meta.url), 'utf8');
const uncappedMissionMigration = await readFile(new URL('../db/migrations/044_remove_layout_mission_count_ceiling.sql', import.meta.url), 'utf8');
const theme = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
const captureUi = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');

test('capture quota reservations are durable and tenant-scoped', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS guided_layout_capture_reservations/);
  assert.match(migration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(migration, /UNIQUE \(user_id,blog_id,sha256\)/);
  assert.match(migration, /UNIQUE \(user_id,blog_id,mission_id,capture_order\)/);
  assert.match(migration, /object_key TEXT NOT NULL UNIQUE CHECK/);
  assert.match(migration, /object_key = 'users\/' \|\| user_id::text/);
});

test('quota checks include active reservations under a cross-instance transaction lock', () => {
  assert.match(routes, /pg_advisory_xact_lock\(hashtextextended\(\$1::text, 7319052026\)\)/);
  assert.match(routes, /guided_layout_capture_reservations WHERE user_id=\$1/);
  assert.match(routes, /guided_layout_capture_reservations WHERE user_id=\$1 AND blog_id=\$2/);
  assert.match(routes, /guided_layout_capture_reservations WHERE user_id=\$1 AND blog_id=\$2\)/);
  assert.doesNotMatch(routes, /AS mission_count,/);
  assert.match(routes, /FOR UPDATE OF s,b/);
});

test('capture finalization promotes the reservation and cleanup preserves recoverability', () => {
  assert.match(routes, /INSERT INTO guided_layout_captures/);
  assert.match(routes, /DELETE FROM guided_layout_capture_reservations WHERE upload_id=\$1 AND user_id=\$2/);
  assert.match(routes, /orphan_object_cleanup_failed/);
  assert.match(routes, /putAttempted = true/);
  assert.match(routes, /let objectCleanupSucceeded = !putAttempted/);
  assert.match(routes, /finalizeCommitAttempted = true/);
  assert.match(routes, /commit_outcome_ambiguous/);
  assert.match(routes, /Keep the durable reservation/);
});

test('orphan reconciliation only deletes recorded stale keys and is idempotent', () => {
  assert.match(routes, /created_at < now\(\) - interval '24 hours'/);
  assert.match(routes, /FOR UPDATE SKIP LOCKED/);
  assert.match(routes, /expectedKey = 'users\/' \+ userId \+ '\/blogs\/' \+ row\.blog_id/);
  assert.match(routes, /row\.object_key !== expectedKey/);
  assert.match(routes, /Delete only the exact private key recorded/);
  assert.match(routes, /Storage DELETE treats 404 as success/);
  assert.doesNotMatch(routes, /listPrivateEditorialCaptureObjects|listBucketObjects/);
});

test('central readiness fails closed until reservation migration is present', () => {
  assert.match(routes, /reservationSchema: schema\.rows\[0\]\?\.reservations_ready === true/);
  assert.match(routes, /migration_039_not_applied/);
  assert.match(routes, /captureRunsSchema: schema\.rows\[0\]\?\.runs_ready === true/);
  assert.match(routes, /captureRunColumns: schema\.rows\[0\]\?\.capture_run_columns_ready === true/);
  assert.match(routes, /sourceRunColumn: schema\.rows\[0\]\?\.source_run_column_ready === true/);
  assert.match(routes, /migration_041_not_applied/);
  assert.match(routes, /migration_042_not_applied/);
  assert.match(routes, /captureOrderUncapped/);
  assert.match(routes, /guided-captures\/reconcile/);
});

test('capture instructions support tablets and notebooks', () => {
  assert.match(theme, /neste dispositivo/);
  assert.match(theme, /@media\(max-height:520px\)[\s\S]*?min-height:44px/);
  assert.match(captureUi, /galeria do dispositivo/);
  assert.match(captureUi, /tela ou aba do Blogger/);
  assert.doesNotMatch(captureUi, /galeria do tablet/);
});

test('quota accounting includes captures while their private objects are being deleted', () => {
  const start = routes.indexOf('const quota = await client.query(');
  const end = routes.indexOf('const q = quota.rows[0];', start);
  assert.ok(start >= 0 && end > start);
  const quotaSql = routes.slice(start, end);
  assert.match(quotaSql, /FROM guided_layout_captures WHERE user_id=\$1\)/);
  assert.doesNotMatch(quotaSql, /guided_layout_captures[^\n]*status='ready'/);
});


test('database migration removes six-image order checks while preserving positive order values', () => {
  assert.match(uncappedMigration, /DROP CONSTRAINT IF EXISTS guided_layout_captures_capture_order_check/);
  assert.match(uncappedMigration, /DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_capture_order_check/);
  assert.equal((uncappedMigration.match(/CHECK \(capture_order > 0\)/g) || []).length, 2);
});


test('native companion upload grants are short-lived, hashed, tenant-scoped and limited to one active run', () => {
  assert.match(companionMigration, /token_hash CHAR\(64\) UNIQUE/);
  assert.match(companionMigration, /FOREIGN KEY \(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
  assert.match(companionMigration, /mission_payload JSONB NOT NULL/);
  assert.match(routes, /guided-captures\/companion-code', currentUser, requireCsrf/);
  assert.match(routes, /randomBytes\(32\)\.toString\('base64url'\)/);
  assert.match(routes, /hashSession\(handoffCode\)/);
  assert.match(routes, /DELETE FROM guided_layout_capture_companion_tokens/);
  assert.match(routes, /interval '15 minutes'/);
  assert.match(routes, /capture_run\.status='active'/);
  assert.match(routes, /authenticateGuidedCaptureUpload/);
  assert.match(routes, /guided_capture_companion_scope_mismatch/);
  assert.match(companionMigration, /mission_payload JSONB/);
  assert.match(routes, /guided-captures\/companion-missions', authenticateGuidedCaptureToken/);
  assert.match(routes, /SELECT grant_row\\.user_id,grant_row\\.blog_id,grant_row\\.capture_run_id,[\\s\\S]*grant_row\\.mission_payload/);
  assert.match(routes, /Buffer\.byteLength\(missionPayload, 'utf8'\)/);
  assert.match(routes, /guided_capture_companion_mission_invalid/);
  assert.match(routes, /migration_043_not_applied/);
  assert.match(routes, /migration_044_not_applied/);
  assert.match(routes, /missionCountUncapped/);
  assert.doesNotMatch(routes, /nextIndex > 30/);
  assert.match(uncappedMissionMigration, /CHECK \(next_index >= 0\)/);
});
