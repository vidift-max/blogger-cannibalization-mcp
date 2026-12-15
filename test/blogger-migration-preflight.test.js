import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('034–036 preflight is SELECT-only and checks ownership blockers before migrations', async () => {
  const sql = await readFile(new URL('../db/preflight/migrations-034-036-readonly.sql', import.meta.url), 'utf8');
  assert.match(sql, /READ-ONLY PREFLIGHT/);
  assert.match(sql, /correction_batch_items_without_batch/);
  assert.match(sql, /correction_batch_items_post_owner_mismatch/);
  assert.match(sql, /correction_batch_items_without_post/);
  assert.match(sql, /correction_batch_items_proposal_owner_mismatch/);
  assert.match(sql, /local_post_rows/);
  assert.match(sql, /local_page_rows/);
  assert.match(sql, /oauth_users_without_app_user/);
  const executable = sql.replace(/^\s*--.*$/gm, '');
  assert.doesNotMatch(executable, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP)\b/i);
});
