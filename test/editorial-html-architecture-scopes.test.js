import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('article and page architectures keep independent active versions with exact-scope precedence', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/022_editorial_html_architecture_scopes.sql', import.meta.url), 'utf8');
  const saveStart = routes.indexOf("router.post('/editorial/html-architecture',");
  const saveEnd = routes.indexOf("// Shared account-wide CSS/JavaScript library", saveStart);
  const saveHandler = routes.slice(saveStart, saveEnd);
  assert.match(saveHandler, /content_type=\$2 AND is_active=TRUE/);
  assert.match(saveHandler, /architecture\.content_type/);
  assert.match(migration, /DROP INDEX IF EXISTS editorial_html_architecture_one_active_per_user/);
  assert.match(migration, /ON editorial_html_architecture_versions\(user_id, content_type\)/);
  assert.match(migration, /WHERE is_active = TRUE/);
  assert.match(routes, /ORDER BY \(content_type=\$2\) DESC,version_no DESC LIMIT 1/);
});

test('the general architecture remains a fallback when no exact article or page model exists', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(routes, /content_type IN \('both',\$2\)[\s\S]{0,120}ORDER BY \(content_type=\$2\) DESC,version_no DESC LIMIT 1/);
  assert.match(routes, /content_type IN \\'both\\',\$2\) ORDER BY \(content_type=\$2\) DESC,version_no DESC LIMIT 1/);
});
