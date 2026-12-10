import test from 'node:test';
import assert from 'node:assert/strict';
import { isRecoveryCronAuthorized } from '../src/indexing-recovery.js';
import { readFile } from 'node:fs/promises';

const recoverySource = await readFile(new URL('../src/indexing-recovery.js', import.meta.url), 'utf8');

test('scheduled recovery endpoint requires a configured token', () => {
  assert.equal(isRecoveryCronAuthorized('token', ''), false);
  assert.equal(isRecoveryCronAuthorized('', 'token'), false);
  assert.equal(isRecoveryCronAuthorized('', ''), false);
});

test('scheduled recovery endpoint accepts only the exact bearer token value', () => {
  assert.equal(isRecoveryCronAuthorized('correct-long-secret', 'correct-long-secret'), true);
  assert.equal(isRecoveryCronAuthorized('wrong-secret', 'correct-long-secret'), false);
  assert.equal(isRecoveryCronAuthorized(' correct-long-secret', 'correct-long-secret'), false);
  assert.equal(isRecoveryCronAuthorized('correct-long-secret ', 'correct-long-secret'), false);
});


test('scheduled recovery atomically claims due active-Blogger jobs to prevent duplicate concurrent runs', () => {
  assert.match(recoverySource, /WITH due AS MATERIALIZED/);
  assert.match(recoverySource, /JOIN blogs b ON b\.id=s\.blog_id AND b\.user_id=s\.user_id AND b\.is_active=TRUE/);
  assert.match(recoverySource, /UPDATE indexing_recovery_settings s[\s\S]*?SET last_run_at=now\(\),updated_at=now\(\)[\s\S]*?FROM due d/);
  assert.match(recoverySource, /s\.last_run_at <= now\(\) - \(d\.interval_hours \* interval '1 hour'\)/);
  assert.match(recoverySource, /RETURNING d\.user_id,d\.blog_id,d\.interval_hours,d\.name,d\.url/);
});

test('scheduled and manual recovery revalidate active Blogger on report reads and writes', () => {
  assert.match(recoverySource, /FROM posts p JOIN blogs b ON b\.id=p\.blog_id AND b\.user_id=p\.user_id AND b\.is_active=TRUE/);
  assert.match(recoverySource, /FROM pages pg JOIN blogs b ON b\.id=pg\.blog_id AND b\.user_id=pg\.user_id AND b\.is_active=TRUE/);
  assert.match(recoverySource, /FROM search_console_inspections i[\s\S]*?b\.is_active=TRUE/);
  assert.match(recoverySource, /WHERE EXISTS \(SELECT 1 FROM blogs WHERE id=\$2 AND user_id=\$1 AND is_active=TRUE\)/);
  assert.match(recoverySource, /active_blogger_changed_during_recovery/);
});
