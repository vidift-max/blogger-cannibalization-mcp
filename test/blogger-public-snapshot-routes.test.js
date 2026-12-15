import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('public HTML snapshot route is mounted and derives URL only from the selected tenant blog', async () => {
  const index = await read('../src/index.js');
  const route = await read('../src/blogger-public-snapshot-routes.js');
  assert.ok(index.includes("createBloggerPublicSnapshotRouter({ currentUser })"));
  assert.ok(route.includes('JOIN editorial_selected_blogs'));
  assert.ok(route.includes('WHERE b.user_id=$1'));
  assert.ok(route.includes('fetchPublicBlogHtml(blog.url)'));
  assert.ok(!route.includes('req.query.url'));
  assert.ok(!route.includes('req.body.url'));
  assert.ok(route.includes('hasBloggerReadScope(scopes)'));
  assert.ok(route.includes('recent.length >= 3'));
  assert.ok(route.includes('Retry-After'));
  assert.ok(route.includes('oauth_tokens WHERE user_id=$1'));
  assert.ok(route.includes('blog_snapshot_rate_limited'));
  assert.ok(route.includes('blogger_public_html_snapshot_captured'));
  assert.ok(route.includes('sha256: snapshot.sha256'));
  assert.ok(!route.includes('INSERT INTO blogger_theme_architectures'));
  assert.ok(!route.includes('encrypted_access_token'));
  assert.ok(!route.includes('encrypted_refresh_token'));
  assert.ok(!route.includes('snapshot.html'));
  assert.ok(route.includes('finalHost: new URL(snapshot.finalUrl).hostname'));
});

test('theme page labels public rendered HTML separately from the original Blogger theme XML', async () => {
  const html = await read('../public/theme.html');
  const script = await read('../public/theme-public-snapshot.js');
  assert.ok(html.includes('id="capturePublicBlogHtml"'));
  assert.ok(html.includes('id="publicHtmlSnapshotSource"'));
  assert.ok(html.includes('/theme-public-snapshot.js'));
  assert.ok(html.includes('Não é o XML original do tema'));
  assert.ok(script.includes("output.textContent = data.html"));
  assert.ok(script.includes("data.isThemeXml !== false"));
  assert.ok(script.includes("credentials: 'same-origin'"));
  assert.ok(script.includes("cache: 'no-store'"));
});
