import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const routes = await readFile(new URL('../src/editorial-media-routes.js', import.meta.url), 'utf8');
const deleteHelper = await readFile(new URL('../src/guided-capture-delete.js', import.meta.url), 'utf8');
const deleteRoute = await readFile(new URL('../src/guided-capture-delete-route.js', import.meta.url), 'utf8');
const library = await readFile(new URL('../public/theme-guided-capture-library.js', import.meta.url), 'utf8');
const captureUi = await readFile(new URL('../public/theme-guided-capture.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../db/migrations/041_guided_layout_capture_runs.sql', import.meta.url), 'utf8');

test('capture-run endpoints accept ordinary numeric Blogger blog IDs', () => {
  assert.ok(routes.includes(String.raw`^[1-9]\d*$`));
  assert.equal(routes.includes(String.raw`^[1-9]\\d*$`), false);
});

test('central Layout inspection runs are created or resumed only for the authenticated owner and selected blog', () => {
  assert.match(routes, /post\('\/guided-captures\/runs', currentUser, requireCsrf/);
  assert.match(routes, /get\('\/guided-captures\/runs\/active', currentUser/);
  assert.match(routes, /selectedCaptureBlog\(req\.user\.id, blogId\)/);
  assert.match(routes, /const resumeRunId = String\(req\.body\?\.resumeRunId \|\| ''\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND architecture_fingerprint=\$4/);
  assert.match(routes, /guided_capture_run_active_elsewhere_requires_resume/);
  assert.match(migration, /guided_layout_capture_runs_one_active_fingerprint/);
  assert.match(routes, /source_capture_run_id=\$3/);
  assert.ok(routes.includes('source_capture_run_id=$3\n           AND architecture_fingerprint=$4'));
  assert.ok(routes.includes('AND EXISTS (SELECT 1 FROM editorial_selected_blogs s\n           WHERE s.user_id=r.user_id AND s.blog_id=r.blog_id)'));
  assert.match(routes, /alreadyCompleted: selectedRun\.rows\[0\]\.status === 'completed'/);
});

test('central gallery requires a run ID and never includes legacy or other-run captures', () => {
  assert.match(routes, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(routes, /capture_run_id=\$3 AND status IN \('ready','deleting'\)/);
  assert.match(routes, /FROM guided_layout_capture_run_progress WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
  assert.match(routes, /guided_capture_run_required/);
});

test('uploads require an active owner-blog-fingerprint run and persist its ID in reservation and capture', () => {
  assert.match(routes, /const captureRunId = String\(req\.body\?\.captureRunId \|\| ''\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND architecture_fingerprint=\$4 AND status='active'/);
  assert.match(routes, /architecture_fingerprint,capture_run_id\)/);
  assert.match(routes, /saved\.architecture_fingerprint, saved\.capture_run_id/);
  assert.match(routes, /capture_run_id=\$6 AND sha256=\$3/);
});

test('mission progress, content reads and deletion are scoped to the same run', () => {
  assert.match(deleteRoute, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(deleteHelper, /capture_run_id=\$3/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_captures[\s\S]*WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND capture_run_id=\$4/);

  assert.match(routes, /INSERT INTO guided_layout_capture_run_progress/);
  assert.match(routes, /c\.capture_run_id=\$3 AND c\.status='ready'/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_capture_run_progress[\s\S]*WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
});

test('central capture client creates a server run, sends its ID, completes it and loads isolated history', () => {
  assert.match(library, /guided-captures\/runs/);
  assert.match(library, /form\.append\('captureRunId', serverRunId\)/);
  assert.match(library, /captureRunId: serverRunId/);
  assert.match(library, /sourceCaptureRunId: items\[0\]\.captureRunId/);
  assert.match(library, /resumeRunId: items\[0\]\.serverCaptureRunId/);
  assert.match(library, /if \(started\.alreadyCompleted\)/);
  assert.match(captureUi, /guided-captures\/runs\/active/);
  assert.match(captureUi, /serverCaptureRunId = active\?\.run\?\.id/);
  assert.match(captureUi, /const startResponse = await fetch\('[^']*guided-captures\/runs'/);
  assert.match(captureUi, /captureRunId=' \+ encodeURIComponent\(serverCaptureRunId\)/);
  assert.match(captureUi, /serverCaptureRunId: serverCaptureRunId \|\| null/);
  assert.match(captureUi, /for \(const saved of savedCaptures\)[\s\S]*serverCaptureRunId/);
  assert.match(captureUi, /central-import:' \+ capture\.id/);
  assert.match(captureUi, /centralImagesUnavailable/);
  assert.ok(captureUi.indexOf('let centralImagesUnavailable = false;') < captureUi.indexOf('const finishMissions = async'));
  assert.match(library, /!item\.centralImported/);
  assert.match(library, /guided-captures\/runs\/'.*\/complete/);
  assert.match(library, /captureRunId=' \+ encodeURIComponent\(run\.id\)/);
});

test('migration binds runs, captures, reservations and progress to the same user and blog', () => {
  assert.match(migration, /UNIQUE \(id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /FOREIGN KEY \(capture_run_id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /guided_layout_capture_run_progress/);
  assert.match(migration, /source_capture_run_id UUID/);
  assert.match(migration, /guided_layout_capture_runs_source_run_unique/);
  assert.match(migration, /enforce_guided_layout_capture_run_required/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OF capture_run_id/);
  assert.match(migration, /guided_layout_capture_run_required/);
  assert.match(migration, /WHERE capture_run_id IS NOT NULL/);
});

test('central gallery requires a run ID and never includes legacy or other-run captures', () => {
  assert.match(routes, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(routes, /capture_run_id=\$3 AND status IN \('ready','deleting'\)/);
  assert.match(routes, /FROM guided_layout_capture_run_progress WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
  assert.match(routes, /guided_capture_run_required/);
});

test('uploads require an active owner-blog-fingerprint run and persist its ID in reservation and capture', () => {
  assert.match(routes, /const captureRunId = String\(req\.body\?\.captureRunId \|\| ''\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND architecture_fingerprint=\$4 AND status='active'/);
  assert.match(routes, /architecture_fingerprint,capture_run_id\)/);
  assert.match(routes, /saved\.architecture_fingerprint, saved\.capture_run_id/);
  assert.match(routes, /capture_run_id=\$6 AND sha256=\$3/);
});

test('mission progress, content reads and deletion are scoped to the same run', () => {
  assert.match(deleteRoute, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(deleteHelper, /capture_run_id=\$3/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_captures[\s\S]*WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND capture_run_id=\$4/);

  assert.match(routes, /INSERT INTO guided_layout_capture_run_progress/);
  assert.match(routes, /c\.capture_run_id=\$3 AND c\.status='ready'/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_capture_run_progress[\s\S]*WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
});

test('central capture client creates a server run, sends its ID, completes it and loads isolated history', () => {
  assert.match(library, /guided-captures\/runs/);
  assert.match(library, /form\.append\('captureRunId', serverRunId\)/);
  assert.match(library, /captureRunId: serverRunId/);
  assert.match(library, /sourceCaptureRunId: items\[0\]\.captureRunId/);
  assert.match(library, /resumeRunId: items\[0\]\.serverCaptureRunId/);
  assert.match(library, /if \(started\.alreadyCompleted\)/);
  assert.match(captureUi, /guided-captures\/runs\/active/);
  assert.match(captureUi, /serverCaptureRunId = active\?\.run\?\.id/);
  assert.match(captureUi, /const startResponse = await fetch\('[^']*guided-captures\/runs'/);
  assert.match(captureUi, /captureRunId=' \+ encodeURIComponent\(serverCaptureRunId\)/);
  assert.match(captureUi, /serverCaptureRunId: serverCaptureRunId \|\| null/);
  assert.match(captureUi, /for \(const saved of savedCaptures\)[\s\S]*serverCaptureRunId/);
  assert.match(captureUi, /central-import:' \+ capture\.id/);
  assert.match(captureUi, /centralImagesUnavailable/);
  assert.ok(captureUi.indexOf('let centralImagesUnavailable = false;') < captureUi.indexOf('const finishMissions = async'));
  assert.match(library, /!item\.centralImported/);
  assert.match(library, /guided-captures\/runs\/'.*\/complete/);
  assert.match(library, /captureRunId=' \+ encodeURIComponent\(run\.id\)/);
});

test('migration binds runs, captures, reservations and progress to the same user and blog', () => {
  assert.match(migration, /UNIQUE \(id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /FOREIGN KEY \(capture_run_id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /guided_layout_capture_run_progress/);
  assert.match(migration, /source_capture_run_id UUID/);
  assert.match(migration, /guided_layout_capture_runs_source_run_unique/);
  assert.match(migration, /enforce_guided_layout_capture_run_required/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OF capture_run_id/);
  assert.match(migration, /guided_layout_capture_run_required/);
  assert.match(migration, /WHERE capture_run_id IS NOT NULL/);
});

test('central Layout inspection runs are created or resumed only for the authenticated owner and selected blog', () => {
  assert.match(routes, /post\('\/guided-captures\/runs', currentUser, requireCsrf/);
  assert.match(routes, /get\('\/guided-captures\/runs\/active', currentUser/);
  assert.match(routes, /selectedCaptureBlog\(req\.user\.id, blogId\)/);
  assert.match(routes, /const resumeRunId = String\(req\.body\?\.resumeRunId \|\| ''\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND architecture_fingerprint=\$4/);
  assert.match(routes, /guided_capture_run_active_elsewhere_requires_resume/);
  assert.match(migration, /guided_layout_capture_runs_one_active_fingerprint/);
  assert.match(routes, /source_capture_run_id=\$3/);
  assert.match(routes, /alreadyCompleted: selectedRun\.rows\[0\]\.status === 'completed'/);
});

test('central gallery requires a run ID and never includes legacy or other-run captures', () => {
  assert.match(routes, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(routes, /capture_run_id=\$3 AND status IN \('ready','deleting'\)/);
  assert.match(routes, /FROM guided_layout_capture_run_progress WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
  assert.match(routes, /guided_capture_run_required/);
});

test('uploads require an active owner-blog-fingerprint run and persist its ID in reservation and capture', () => {
  assert.match(routes, /const captureRunId = String\(req\.body\?\.captureRunId \|\| ''\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND architecture_fingerprint=\$4 AND status='active'/);
  assert.match(routes, /architecture_fingerprint,capture_run_id\)/);
  assert.match(routes, /saved\.architecture_fingerprint, saved\.capture_run_id/);
  assert.match(routes, /capture_run_id=\$6 AND sha256=\$3/);
});

test('mission progress, content reads and deletion are scoped to the same run', () => {
  assert.match(deleteRoute, /const runId = String\(req\.query\.captureRunId \|\| ''\)/);
  assert.match(deleteHelper, /capture_run_id=\$3/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_captures[\s\S]*WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND capture_run_id=\$4/);

  assert.match(routes, /INSERT INTO guided_layout_capture_run_progress/);
  assert.match(routes, /c\.capture_run_id=\$3 AND c\.status='ready'/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_capture_run_progress[\s\S]*WHERE user_id=\$1 AND blog_id=\$2 AND capture_run_id=\$3/);
});

test('central capture client creates a server run, sends its ID, completes it and loads isolated history', () => {
  assert.match(library, /guided-captures\/runs/);
  assert.match(library, /form\.append\('captureRunId', serverRunId\)/);
  assert.match(library, /captureRunId: serverRunId/);
  assert.match(library, /sourceCaptureRunId: items\[0\]\.captureRunId/);
  assert.match(library, /resumeRunId: items\[0\]\.serverCaptureRunId/);
  assert.match(library, /if \(started\.alreadyCompleted\)/);
  assert.match(captureUi, /guided-captures\/runs\/active/);
  assert.match(captureUi, /serverCaptureRunId = active\?\.run\?\.id/);
  assert.match(captureUi, /const startResponse = await fetch\('[^']*guided-captures\/runs'/);
  assert.match(captureUi, /captureRunId=' \+ encodeURIComponent\(serverCaptureRunId\)/);
  assert.match(captureUi, /serverCaptureRunId: serverCaptureRunId \|\| null/);
  assert.match(captureUi, /for \(const saved of savedCaptures\)[\s\S]*serverCaptureRunId/);
  assert.match(captureUi, /central-import:' \+ capture\.id/);
  assert.match(captureUi, /centralImagesUnavailable/);
  assert.ok(captureUi.indexOf('let centralImagesUnavailable = false;') < captureUi.indexOf('const finishMissions = async'));
  assert.match(library, /!item\.centralImported/);
  assert.match(library, /guided-captures\/runs\/'.*\/complete/);
  assert.match(library, /captureRunId=' \+ encodeURIComponent\(run\.id\)/);
});

test('migration binds runs, captures, reservations and progress to the same user and blog', () => {
  assert.match(migration, /UNIQUE \(id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /FOREIGN KEY \(capture_run_id,\s*user_id,\s*blog_id\)/);
  assert.match(migration, /guided_layout_capture_run_progress/);
  assert.match(migration, /source_capture_run_id UUID/);
  assert.match(migration, /guided_layout_capture_runs_source_run_unique/);
  assert.match(migration, /enforce_guided_layout_capture_run_required/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OF capture_run_id/);
  assert.match(migration, /guided_layout_capture_run_required/);
  assert.match(migration, /WHERE capture_run_id IS NOT NULL/);
});

test('capture deletion persists a retryable tombstone and resets run progress before object removal', () => {
  assert.match(deleteHelper, /status IN \('ready','deleting'\)/);
  assert.match(deleteHelper, /await client\.query\('BEGIN'\)/);
  assert.match(deleteHelper, /FOR UPDATE OF c/);
  assert.match(deleteHelper, /UPDATE guided_layout_captures SET status='deleting'/);
  assert.match(deleteHelper, /DELETE FROM guided_layout_capture_run_progress/);
  assert.ok(deleteHelper.indexOf('DELETE FROM guided_layout_capture_run_progress') < deleteHelper.indexOf("await client.query('COMMIT')"));
  assert.ok(deleteHelper.indexOf("await client.query('COMMIT')") < deleteHelper.indexOf('await deleteObject'));
  assert.match(deleteRoute, /guided_capture_delete_retry_required/);
  assert.doesNotMatch(deleteHelper, /SET status='ready'/);
});

test('server-side capture deletion refuses active inspection runs', () => {
  assert.match(deleteHelper, /JOIN guided_layout_capture_runs r/);
  assert.match(deleteHelper, /r\.status AS run_status/);
  assert.match(deleteHelper, /run_status !== 'completed'/);
  assert.match(deleteRoute, /guided_capture_active_run_deletion_blocked/);
});

test('resuming a central Layout inspection is bound to its exact originating local inspection', () => {
  assert.ok(routes.includes(
    'WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND architecture_fingerprint=$4 AND source_capture_run_id=$5'
  ));
  assert.match(routes, /const sourceRunId = String\(req\.body\?\.sourceCaptureRunId \|\| ''\)/);
  assert.match(routes, /const sourceRunId = String\(req\.query\.sourceCaptureRunId \|\| ''\)/);
  assert.match(library, /sourceCaptureRunId: items\[0\]\.captureRunId/);
  assert.match(captureUi, /sourceCaptureRunId=' \+ encodeURIComponent\(captureRunId\)/);
});

test('central gallery owns its IndexedDB persistence helper instead of relying on another module scope', () => {
  assert.match(library, /async function persistCaptures/);
  assert.match(library, /const tx = db[.]transaction\(STORE, 'readwrite'\)/);
  assert.match(library, /const store = tx[.]objectStore[(]STORE[)][;]/);
  assert.match(library, /for \(const record of records\) store[.]put[(]record[)]/);
  assert.match(library, /tx[.]oncomplete = resolve/);
  assert.match(library, /await persistCaptures[(]items[.]map/);
});

test('central sync marks local evidence imported only after run completion or exact remote verification', () => {
  assert.match(library, /async function markLocalCapturesImported\(items, serverRunId\)/);
  assert.match(library, /await markLocalCapturesImported\(items, serverRunId\)/);
  assert.match(library, /async function verifyCompletedRunCaptures\(blogId, serverRunId, items\)/);
  assert.match(library, /if \(started\.alreadyCompleted\) \{[\s\S]*verifyCompletedRunCaptures/);
  assert.match(library, /completed_run_evidence_mismatch/);
});

test('a duplicate upload is accepted only when matching evidence already belongs to the same server run', () => {
  assert.match(library, /duplicateBelongsToThisRun/);
  assert.match(library, /capture\.sha256 === item\.digest/);
  assert.match(library, /capture\.mission_id === item\.missionId/);
  assert.match(library, /Number\(capture\.capture_order\) === Number\(item\.order\)/);
  assert.match(library, /if \(!duplicateBelongsToThisRun\) throw error/);
});

test('capture deduplication fails closed when Web Crypto SHA-256 is unavailable', () => {
  assert.match(captureUi, /async function imageDigest\(blob\) \{[\s\S]*if \(!globalThis\.crypto\?\.subtle\)/);
  assert.match(captureUi, /hash seguro para validar as capturas/);
  assert.doesNotMatch(captureUi, /return String\(blob\.size\) \+ ':' \+ blob\.type/);
});
