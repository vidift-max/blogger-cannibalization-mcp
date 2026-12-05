import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/data-export.js', import.meta.url), 'utf8');

test('database export scopes every table to the authenticated owner', () => {
  assert.match(source, /app_users WHERE id=\\$1 AND id>\\$2/);
  for (const table of ['blogs', 'posts', 'post_backups', 'analysis_runs', 'audit_events', 'correction_batches']) {
    assert.match(source, new RegExp(table + ' WHERE user_id=\\\\$1 AND id>\\\\$2'));
  }
  assert.match(source, /correction_batches batch ON batch\\.id=item\\.batch_id/);
  assert.match(source, /WHERE batch\\.user_id=\\$1 AND item\\.id>\\$2/);
});

test('database export excludes credentials and runs in a read-only transaction', () => {
  assert.match(source, /BEGIN READ ONLY/);
  assert.match(source, /oauth_tokens: 'Google OAuth tokens are intentionally omitted/);
  assert.match(source, /user_sessions: 'Active sessions and CSRF hashes are intentionally omitted/);
  assert.doesNotMatch(source, /SELECT \\* FROM oauth_tokens/);
  assert.doesNotMatch(source, /SELECT \\* FROM user_sessions/);
});

test('database export streams bounded pages directly into ZIP entries', () => {
  assert.match(source, /import \\{ Readable \\} from 'node:stream'/);
  assert.match(source, /const PAGE_SIZE = 100/);
  assert.match(source, /Readable\\.from\\(\\(async function\\* \\(\\)/);
  assert.match(source, /archive\\.append\\(rowStream, \\{ name: `data\\/\\$\\{table\\}\\.jsonl` \\}\\)/);
  assert.doesNotMatch(source, /const chunks = \\[\\]/);
  assert.doesNotMatch(source, /chunks\\.join/);
});

test('row counts are emitted after streamed table entries', () => {
  assert.match(source, /counts\\[table\\] = total/);
  assert.match(source, /row_counts: counts/);
  assert.match(source, /name: 'row-counts\\.json'/);
});
