import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('Blogger XML snapshots are encrypted and scoped to the authenticated selected tenant blog', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/035_blogger_theme_architectures.sql', import.meta.url), 'utf8');
  const index = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  const db = await readFile(new URL('../src/db.js', import.meta.url), 'utf8');
  const migrate = await readFile(new URL('../src/migrate.js', import.meta.url), 'utf8');
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(routes, /router\.get\('\/integrations\/blogger\/theme-architecture', currentUser/);
  assert.match(routes, /router\.put\('\/integrations\/blogger\/theme-architecture', currentUser, requireCsrf/);
  assert.match(routes, /JOIN editorial_selected_blogs s ON s\.user_id=b\.user_id AND s\.blog_id=b\.id/);
  assert.match(routes, /WHERE b\.user_id=\$1 LIMIT 1/);
  assert.match(routes, /encryptSecret\(xml\)/);
  assert.match(routes, /decryptSecret\(saved\.rows\[0\]\.encrypted_xml\)/);
  assert.match(routes, /sha256\(xml\)/);
  assert.match(routes, /sha256\(xml\) !== String\(saved\.rows\[0\]\.source_sha256\)/);
  assert.match(routes, /Cache-Control', 'no-store, private'/);
  assert.match(routes, /ORDER BY created_at DESC,id DESC LIMIT 1/);
  assert.ok(routes.includes('ON CONFLICT(user_id,blog_id,source_sha256)'));
  assert.match(routes, /created_at=now\(\)/);
  assert.match(routes, /versions: versions\.rows\.map/);
  assert.match(routes, /versionChanged/);
  assert.match(migration, /id BIGSERIAL PRIMARY KEY/);
  assert.match(migration, /REFERENCES app_users\(id\)/);
  assert.ok(migration.includes('FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE'));
  assert.ok(migration.includes('CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_theme_uidx ON blogs(id,user_id)'));
  assert.ok(migration.includes('UNIQUE (user_id, blog_id, source_sha256)'));
  assert.match(migration, /encrypted_xml TEXT NOT NULL/);
  assert.match(index, /express\.json\(\{ limit: '3mb' \}\)/);
  assert.ok(db.includes('export async function migrate({ only = null } = {})'));
  assert.ok(db.includes('const requestedFiles = only === null ? allFiles : (Array.isArray(only) ? only : [only])'));
  assert.ok(db.includes('const files = requestedFiles'));
  assert.ok(migrate.includes("process.argv.indexOf('--only')"));
  assert.equal(packageJson.scripts['migrate:theme-architecture'], 'node src/migrate.js --only 035_blogger_theme_architectures.sql');
});

test('XML upload UI gates the Layout exam until a selected blog has a valid theme file', async () => {
  const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
  assert.match(html, /const setUnlocked=value/);
  assert.match(html, /if\(layout\)layout\.hidden=!value/);
  assert.match(html, /await restoreReady/);
  assert.match(html, /theme-architecture/);
  assert.match(html, /renderVersions\(remote\.versions\)/);
  const analyzer = await readFile(new URL('../public/theme-audit.js', import.meta.url), 'utf8');
  assert.ok(analyzer.includes('Copiar prompt deste Gadget para ChatGPT'));
  assert.ok(analyzer.includes('showaddelement'));
  assert.ok(analyzer.includes('maxwidgets'));
  assert.match(html, /detectEditorialCategory/);
  assert.ok(html.includes('profile/scan'));
  assert.match(html, /method:'PUT'/);
  assert.match(html, /x-csrf-token/);
  assert.match(html, /2_000_000/);
  assert.match(html, /baixe o XML do tema no Blogger/i);
});

test('the XML upload and gated Layout browser script parses without syntax errors', async () => {
  const html = await readFile(new URL('../public/theme.html', import.meta.url), 'utf8');
  const inline = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1].trim()).filter(Boolean);
  assert.equal(inline.length, 1);
  assert.doesNotThrow(() => new vm.Script(inline[0]));
});
