import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../public/proposals.html', import.meta.url), 'utf8');

test('interrupted proposal recovery is authenticated, CSRF-protected, and serialized by the same blog lock', () => {
  const start = routes.indexOf("'/proposals/:id/recover'");
  const end = routes.indexOf("'/proposals/:id/restore'", start);
  const route = routes.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.ok(route.includes('currentUser'));
  assert.ok(route.includes('requireCsrf'));
  assert.ok(route.includes('pg_advisory_lock(hashtextextended($1, 0))'));
  assert.ok(route.includes('pg_advisory_unlock(hashtextextended($1, 0))'));
  assert.ok(route.includes('FOR UPDATE'));
  assert.ok(route.includes("status='recovery_required'"));
  assert.ok(route.includes('getPost('));
  assert.ok(!route.includes('updatePost('), 'recovery must never issue a Blogger write');
});

test('recovery state migration is idempotent and preserves interrupted operation direction', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS interrupted_operation TEXT/);
  assert.match(migration, /'recovery_required'/);
  assert.match(migration, /interrupted_operation IN \('applying','restoring'\)/);
});

test('proposal UI exposes manual verification for interrupted operations and warns that it is read-only', () => {
  assert.ok(ui.includes('id="recover"'));
  assert.ok(ui.includes("'applying', 'restoring', 'recovery_required'"));
  assert.ok(ui.includes('/recover'));
  assert.ok(ui.includes('não publica nem restaura nada'));
});

test('recovery-only proposal view hides publish and reject actions before revealing verification', () => {
  const detailStart = ui.indexOf('async function openProposal');
  const detailEnd = ui.indexOf('async function recoverProposal', detailStart);
  const detail = ui.slice(detailStart, detailEnd);
  assert.ok(detail.indexOf("$('approve').classList.add('hidden')") < detail.indexOf("currentProposal.status === 'pending'"));
  assert.ok(detail.indexOf("$('reject').classList.add('hidden')") < detail.indexOf("currentProposal.status === 'pending'"));
  assert.ok(detail.includes("$('recover').classList.remove('hidden')"));
});

test('ambiguous Blogger write failures remain interrupted until read-only recovery verifies remote state', () => {
  const start = routes.indexOf("'/proposals/:id/approve'");
  const end = routes.indexOf("'/proposals/:id/recover'", start);
  const approval = routes.slice(start, end);
  const writeCatch = approval.slice(approval.indexOf('} catch (writeError)'), approval.indexOf('const appliedVersionUpdatedAt'));
  assert.ok(writeCatch.includes('Keep the proposal in "applying"'));
  assert.ok(!writeCatch.includes("SET status='pending'"));
  assert.ok(approval.includes("SET status='pending'") , 'safe pre-write/read failures may still return to pending');
});

test('ambiguous Blogger restore failures remain restoring until read-only recovery verifies remote state', () => {
  const start = routes.indexOf("'/proposals/:id/restore'");
  const end = routes.indexOf("'/proposals/:id/recover'", start);
  const restore = routes.slice(start, end);
  const writeCatch = restore.slice(restore.indexOf('} catch (writeError)'), restore.indexOf("SET status='restored'"));
  assert.ok(writeCatch.includes('Keep "restoring"'));
  assert.ok(!writeCatch.includes("SET status='applied'"));
});
