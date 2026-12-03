import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/admin-backup.js', import.meta.url), 'utf8');
const page = readFileSync(new URL('../private/admin-backup.html', import.meta.url), 'utf8');

test('admin backup fails closed unless ADMIN_EMAILS explicitly authorizes the signed-in account', () => {
  assert.match(source, /process\\.env\\.ADMIN_EMAILS/);
  assert.match(source, /admin_not_configured_or_forbidden/);
  assert.match(source, /adminBackupRouter.get\\('\/page', requireAdminSession/);
  assert.match(source, /csrf_invalid/);
  assert.match(source, /session_expired/);
});

test('backup export uses bounded PostgreSQL cursor batches and private no-cache headers', () => {
  assert.match(source, /information_schema\\.tables/);
  assert.match(source, /DECLARE admin_backup_cursor NO SCROLL CURSOR FOR SELECT \\* FROM/);
  assert.match(source, /FETCH FORWARD \\${BATCH_SIZE} FROM admin_backup_cursor/);
  assert.match(source, /const BATCH_SIZE = 250/);
  assert.match(source, /Cache-Control/);
  assert.match(source, /Content-Disposition/);
  assert.match(source, /createHash\\('sha256'\\)/);
  assert.match(source, /listPosts\\(bloggerAuth/);
  assert.match(source, /listPages\\(bloggerAuth/);
  assert.doesNotMatch(source, /const databaseFiles|const bloggerFiles/);
  assert.doesNotMatch(source, /UPDATE oauth_tokens/);
  assert.doesNotMatch(source, /DROP TABLE|TRUNCATE TABLE|DELETE FROM (?!audit_events)/i);
});

test('backup package declares limitations and sensitive OAuth content', () => {
  assert.match(source, /nao e um arquivo nativo pg_dump/);
  assert.match(source, /oauth_tokens/);
  assert.match(page, /não é um backup nativo pg_dump|não um backup nativo pg_dump/);
  assert.match(page, /tokens OAuth criptografados/);
});

test('admin page calls protected status and export endpoints with CSRF', () => {
  assert.match(page, /\/api\/admin-backup\/status/);
  assert.match(page, /\/api\/admin-backup\/export/);
  assert.match(page, /x-csrf-token/);
  assert.match(page, /noindex,nofollow/);
  assert.match(page, /conexão foi interrompida|conexão foi interrompida/i);
});
