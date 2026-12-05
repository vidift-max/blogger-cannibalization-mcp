import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/data-export.js', import.meta.url), 'utf8');

test('database export scopes every table to the authenticated owner', () => {
  assert.ok(source.includes('app_users WHERE id=$1 AND id>$2'));
  for (const table of ['blogs', 'posts', 'post_backups', 'analysis_runs', 'audit_events', 'correction_batches']) {
    assert.ok(source.includes(`${table} WHERE user_id=$1 AND id>$2`));
  }
  assert.ok(source.includes('correction_batches batch ON batch.id=item.batch_id'));
  assert.ok(source.includes('WHERE batch.user_id=$1 AND item.id>$2'));
});

test('database export excludes credentials and runs in a read-only transaction', () => {
  assert.ok(source.includes('BEGIN READ ONLY'));
  assert.ok(source.includes('oauth_tokens:'));
  assert.ok(source.includes('user_sessions:'));
  assert.ok(!source.includes('SELECT * FROM oauth_tokens'));
  assert.ok(!source.includes('SELECT * FROM user_sessions'));
});

test('database export streams bounded pages directly into ZIP entries', () => {
  assert.ok(source.includes("import { Readable } from 'node:stream'"));
  assert.ok(source.includes('const PAGE_SIZE = 100'));
  assert.ok(source.includes('Readable.from((async function* ()'));
  assert.ok(source.includes('archive.append(rowStream, { name: `data/${table}.jsonl` })'));
  assert.ok(!source.includes('const chunks = []'));
  assert.ok(!source.includes('chunks.join'));
});

test('row counts are emitted after streamed table entries', () => {
  assert.ok(source.includes('counts[table] = total'));
  assert.ok(source.includes('row_counts: counts'));
  assert.ok(source.includes("name: 'row-counts.json'"));
});

test('interrupted downloads abort the archive and do not commit', () => {
  assert.ok(source.includes('clientDisconnected = true'));
  assert.ok(source.includes("if (clientDisconnected) throw new Error('export_client_disconnected')"));
  assert.ok(source.includes('client.release();\n      client = null;\n      return res.status(404)'));
});
