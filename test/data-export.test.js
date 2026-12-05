import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/data-export.js', import.meta.url), 'utf8');

test('database export scopes every table to the authenticated owner', () => {
  assert.match(source, /app_users WHERE id=\\$1 AND id>\\$2/);
  for (const table of ['blogs', 'posts', 'pages', 'post_backups', 'analysis_runs', 'sync_runs', 'audit_events', 'correction_batches']) {
    assert.match(source, new RegExp(table + ' WHERE user_id=\\\\$1 AND id>\\\\$2'));
  }
  assert.match(source, /correction_batches batch ON batch\\.id=item\\.batch_id/);
  assert.match(source, /WHERE batch\\.user_id=\\$1 AND item\\.id>\\$2/);
});

test('database export excludes credentials and is read-only', () => {
  assert.match(source, /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
  assert.match(source, /oauth_tokens: 'Google OAuth tokens are intentionally omitted/);
  assert.match(source, /user_sessions: 'Active sessions and CSRF hashes are intentionally omitted/);
  assert.doesNotMatch(source, /SELECT \\* FROM oauth_tokens/);
  assert.doesNotMatch(source, /SELECT \\* FROM user_sessions/);
});

test('ZIP export streams table rows with bounded memory and checksums', () => {
  assert.match(source, /new PassThrough\\(\\)/);
  assert.match(source, /archive\\.append\\(tableStream/);
  assert.match(source, /await writeChunk\\(tableStream, line\\)/);
  assert.match(source, /createHash\\('sha256'\\)/);
  assert.match(source, /table_checksums: checksums/);
  assert.match(source, /const PAGE_SIZE = 25/);
  assert.doesNotMatch(source, /const chunks = \\[\\]/);
  assert.doesNotMatch(source, /chunks\\.join/);
  assert.match(source, /if \\(res\\.destroyed\\) throw new Error\\('export_client_disconnected'\\)/);
});

test('export covers every application table declared by migrations except credentials', () => {
  const migrations = [
    readFileSync(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8'),
    readFileSync(new URL('../db/migrations/002_editorial_sync.sql', import.meta.url), 'utf8')
  ].join('\\\\n');
  const declared = [...migrations.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/gi)]
    .map(match => match[1])
    .filter(table => !['oauth_tokens', 'user_sessions'].includes(table));
  const queryKeys = [...source.matchAll(/^  ([a-z_]+):/gm)].map(match => match[1]);
  assert.deepEqual([...queryKeys].sort(), [...declared].sort());
});

test('ZIP archive starts consuming queued streams before producers write rows', () => {
  const finalizeAt = source.indexOf('const archiveDone = archive.finalize()');
  const writeAt = source.indexOf('await writeChunk(tableStream, line)');
  const appendAt = source.indexOf('archive.append(tableStream');
  assert.ok(appendAt >= 0, 'table streams are queued');
  assert.ok(finalizeAt > appendAt, 'archive is finalized after streams are queued');
  assert.ok(writeAt > finalizeAt, 'rows are written only after archive consumption starts');
  assert.match(source, /export_stream_closed_before_drain/);
  assert.match(source, /const archiveDone = archive\\.finalize\\(\\)/);
  assert.match(source, /archive\\.finalize\\(\\)\\.catch\\(error => \\{ archiveError = error; \\}\\)/);
});

test('export skips application tables absent from the connected database schema', () => {
  assert.match(source, /FROM information_schema\\.tables/);
  assert.match(source, /const tables = ALL_TABLES\\.filter\\(table => existingTableNames\\.has\\(table\\)\\)/);
  assert.match(source, /tables,\\s*excluded:/);
});

test('legacy Render export uses a separate optional connection and same owner authorization', () => {
  assert.match(source, /process\\.env\\.LEGACY_DATABASE_URL/);
  assert.match(source, /dataExportRouter\\.get\\('\\/legacy-download', authorizeExport/);
  assert.match(source, /streamDatabaseExport\\(req, res, next, legacyPool\\)/);
  assert.match(source, /legacy_export_not_configured/);
  assert.match(source, /streamDatabaseExport\\(req, res, next, pool\\)/);
});
