import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const routes = readFileSync(new URL('../src/routes.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/editorial-create.html', import.meta.url), 'utf8');

test('version history endpoint is authenticated, owner-scoped and read-only', () => {
  const start = routes.indexOf("router.get('/editorial/drafts/:id/versions'");
  const end = routes.indexOf("router.get('/editorial/drafts/:id'", start);
  assert.ok(start >= 0 && end > start);
  const handler = routes.slice(start, end);
  assert.match(handler, /currentUser/);
  assert.match(handler, /v\.draft_id=\$1 AND v\.user_id=\$2/);
  assert.match(handler, /ORDER BY v\.version_no DESC LIMIT 50/);
  assert.doesNotMatch(handler, /INSERT INTO|UPDATE editorial_drafts|Blogger|publish/i);
});

test('draft editor can load a previous snapshot without overwriting the stored version', () => {
  assert.match(ui, /\/versions/);
  assert.match(ui, /snapshot\.content_json/);
  assert.match(ui, /snapshot\.custom_css/);
  assert.match(ui, /snapshot\.custom_js/);
  assert.match(ui, /nova versão, sem apagar as anteriores/);
  assert.match(html, /id="editorialVersionHistory"/);
});
