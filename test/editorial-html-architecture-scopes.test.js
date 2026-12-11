import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('article and page architectures keep independent active versions with exact-scope precedence', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/022_editorial_html_architecture_scopes.sql', import.meta.url), 'utf8');
  const saveStart = routes.indexOf("router.post('/editorial/html-architecture',");
  const saveEnd = routes.indexOf("// Shared account-wide CSS/JavaScript library", saveStart);
  const saveHandler = routes.slice(saveStart, saveEnd);
  assert.match(saveHandler, /blog_id=\$2 AND content_type=\$3 AND is_active=TRUE/);
  assert.match(saveHandler, /architecture\.content_type/);
  assert.match(migration, /DROP INDEX IF EXISTS editorial_html_architecture_one_active_per_scope/);
  assert.match(migration, /ON editorial_html_architecture_versions\(user_id,blog_id,content_type\)/);
  assert.match(migration, /WHERE is_active=TRUE AND blog_id IS NOT NULL/);
  assert.match(routes, /ORDER BY \(content_type=\$2\) DESC,version_no DESC LIMIT 1/);
});

test('the general architecture remains a fallback when no exact article or page model exists', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.ok(routes.includes('content_type IN'));
  assert.ok(routes.includes('ORDER BY (content_type=$2) DESC,version_no DESC LIMIT 1'));
});


test('preview validation prefers the exact article/page architecture over the general fallback', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const validationStart = routes.indexOf("router.post('/editorial/validate-claude-response',");
  const validationEnd = routes.indexOf('// Private editorial drafts', validationStart);
  const handler = routes.slice(validationStart, validationEnd);
  assert.ok(handler.includes('content_type IN'));
  assert.ok(handler.includes('ORDER BY (content_type=$2) DESC,version_no DESC LIMIT 1'));
});
test('architecture history API exposes every active scope and UI renders each one', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(routes, /active_by_scope: Object\.fromEntries\(active\.rows\.map/);
  assert.match(routes, /ORDER BY CASE content_type WHEN 'article' THEN 1 WHEN 'page' THEN 2 ELSE 3 END/);
  assert.match(ui, /Object\.values\(data\.active_by_scope/);
  assert.match(ui, /for \(const item of activeArchitectures\)/);
});

test('HTML import UI no longer exposes manual global asset fields', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /Modelo estrutural do seu artigo ou página/);
  assert.match(html, /Extrair estrutura automaticamente/);
  assert.match(html, /Salvar estrutura extraída/);
  assert.doesNotMatch(html, /id="globalAssetLibrary"|id="globalCss"|id="globalJs"|id="globalDesignTokens"/);
  assert.doesNotMatch(ui, /\$\('globalCss'\)|\$\('globalJs'\)|\$\('globalDesignTokens'\)|loadGlobalAssetLibrary/);
});


test('architecture and extracted asset libraries are scoped to the currently selected Blogger', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/030_editorial_assets_per_blog.sql', import.meta.url), 'utf8');
  assert.match(routes, /SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$1 LIMIT 1/);
  assert.match(routes, /editorial_html_architecture_versions WHERE user_id=\$1 AND blog_id=\$2/);
  assert.match(routes, /editorial_asset_library_versions WHERE user_id=\$1 AND blog_id=\$2/);
  assert.match(migration, /ON editorial_html_architecture_versions\(user_id,blog_id,content_type\)/);
  assert.match(migration, /ON editorial_asset_library_versions\(user_id,blog_id\)/);
  assert.match(migration, /FOREIGN KEY\(blog_id,user_id\) REFERENCES blogs\(id,user_id\)/);
});
