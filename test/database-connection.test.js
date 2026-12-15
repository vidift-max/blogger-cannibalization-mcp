import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildDatabaseConnectionString } from '../src/database-connection.js';

test('production database URLs explicitly require full TLS verification', () => {
  const source = 'postgresql://user:secret@example.neon.tech/app?sslmode=require&options=project%3Ddemo';
  const result = new URL(buildDatabaseConnectionString(source, { production: true }));
  assert.equal(result.searchParams.get('sslmode'), 'verify-full');
  assert.equal(result.searchParams.get('options'), 'project=demo');
  assert.equal(result.username, 'user');
  assert.equal(result.password, 'secret');
});

test('production normalizes legacy SSL modes and adds strict mode when absent', () => {
  for (const mode of ['prefer', 'require', 'verify-ca', 'verify-full']) {
    const url = new URL(buildDatabaseConnectionString(
      'postgres://user:secret@db.example/app?sslmode=' + mode,
      { production: true }
    ));
    assert.equal(url.searchParams.get('sslmode'), 'verify-full');
  }
  const withoutMode = new URL(buildDatabaseConnectionString('postgres://user:secret@db.example/app', { production: true }));
  assert.equal(withoutMode.searchParams.get('sslmode'), 'verify-full');
});

test('non-production database URLs are left unchanged', () => {
  const source = 'postgres://user:secret@localhost/app';
  assert.equal(buildDatabaseConnectionString(source), source);
});

test('rejects missing or invalid production database URLs', () => {
  assert.throws(() => buildDatabaseConnectionString('', { production: true }), /database_url_required/);
  assert.throws(() => buildDatabaseConnectionString('not-a-url', { production: true }), /database_url_invalid/);
  assert.throws(() => buildDatabaseConnectionString('https://example.com/db', { production: true }), /database_url_invalid/);
});


test('legacy export PostgreSQL pool uses the same production TLS normalization', async () => {
  const source = await readFile(new URL('../src/data-export.js', import.meta.url), 'utf8');
  assert.match(source, /import \\{ buildDatabaseConnectionString \\} from '\\.\\/database-connection\\.js'/);
  assert.match(source, /buildDatabaseConnectionString/);
  assert.match(source, /process\.env\.LEGACY_DATABASE_URL/);
  assert.doesNotMatch(source, /rejectUnauthorized:\s*false/);
});
