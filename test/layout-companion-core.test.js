import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { isAllowedLayoutUrl, safeSnapshotName } from '../extensions/layout-companion/core.js';

test('Layout probe accepts only the official HTTPS Blogger Layout path', () => {
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout/123'), true);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout'), true);
  assert.equal(isAllowedLayoutUrl('http://www.blogger.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://blogger.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/posts/123'), false);
  assert.equal(isAllowedLayoutUrl('https://example.com/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com.evil.example/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com@evil.example/blog/layout/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/posts/123?next=/blog/layout'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout-extra/123'), false);
  assert.equal(isAllowedLayoutUrl('https://www.blogger.com/blog/layout/123#settings'), true);
  assert.equal(isAllowedLayoutUrl('not a URL'), false);
});

test('diagnostic file names are safe and bounded', () => {
  assert.equal(safeSnapshotName('Meu Blog — Finanças'), 'Meu-Blog-Financas');
  assert.equal(safeSnapshotName('../../conta?token=abc'), 'conta-token-abc');
  assert.equal(safeSnapshotName(''), 'blogger-layout');
  assert.ok(safeSnapshotName('a'.repeat(100)).length <= 48);
});

test('companion manifest keeps permissions minimal and scoped to an explicit action', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const manifestPath = resolve(here, '../extensions/layout-companion/manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'scripting', 'storage']);
  assert.deepEqual(manifest.optional_host_permissions, ['http://127.0.0.1/*']);
  assert.equal('host_permissions' in manifest, false);
  assert.equal('content_scripts' in manifest, false);
});

test('companion probe revalidates the active document before reading its DOM', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = await readFile(resolve(here, '../extensions/layout-companion/popup.js'), 'utf8');
  assert.ok(source.includes("location.origin !== 'https://www.blogger.com'"));
  assert.ok(source.includes("location.pathname.startsWith('/blog/layout/')"));
  assert.match(source, /Inspeção cancelada/);
  assert.match(source, /document\.querySelectorAll\(selector\)/);
  assert.doesNotMatch(source, /document\.cookie|localStorage|sessionStorage|XMLHttpRequest/);
  assert.match(source, /chrome\.permissions\.request/);
  assert.match(source, /chrome\.runtime\.id/);
  assert.match(source, /chrome\.storage\.session\.set/);
  assert.match(source, /chrome\.storage\.session\.get/);
  assert.match(source, /blogger-layout-camera:\/\/pair/);
  assert.match(source, /chrome\.tabs\.create\(\{ url: deepLink, active: true \}\)/);
  assert.match(source, /http:\/\/127\.0\.0\.1:43127\/pair/);
  assert.match(source, /http:\/\/127\.0\.0\.1:43127\/observation/);
  assert.doesNotMatch(source, /fetch\(['"]https?:\/\/(?!127\.0\.0\.1)/);
  assert.match(source, /isSensitiveAccountControl/);
  assert.match(source, /safeAttribute/);
  assert.match(source, /structuralClasses = new Set/);
  assert.doesNotMatch(source, /id: safeAttribute\(element\.id\)/);
  assert.match(source, /Element IDs and arbitrary class names can contain tenant-specific identifiers/);
  assert.match(source, /email-redacted/);
  assert.match(source, /blogger-layout-dom\.json/);
  assert.doesNotMatch(source, /title: document\\.title/);
  assert.match(source, /account\|conta\|profile\|perfil/);
  assert.match(source, /header,nav,\[role="banner"\],\[role="navigation"\]/);
});


test('browser diagnostic export is bounded to the server 96 KiB observation contract', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = await readFile(resolve(here, '../extensions/layout-companion/popup.js'), 'utf8');
  assert.match(source, /TextEncoder/);
  assert.match(source, /96 \* 1024/);
  assert.match(source, /snapshot\.nodes\.pop\(\)/);
  assert.match(source, /snapshot\.counts\.included = snapshot\.nodes\.length/);
  assert.match(source, /snapshot\.counts\.truncated = true/);
  assert.match(source, /JSON\.stringify\(snapshot\)\]/);
  assert.match(source, /output\.textContent = JSON\.stringify\(snapshot, null, 2\)/);
  assert.match(source, /new Blob\(\[JSON\.stringify\(snapshot\)\]/);
});
