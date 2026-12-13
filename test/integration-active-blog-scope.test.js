import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Search Console catalog and content routes are scoped to the active Blogger', async () => {
  const source = await readFile(new URL('../src/search-console.js', import.meta.url), 'utf8');
  assert.match(source, /JOIN editorial_selected_blogs selected/);
  assert.match(source, /selected\.blog_id=b\.id/);
  assert.match(source, /WHERE b\.id=\$1 AND b\.user_id=\$2/);
  assert.match(source, /WHERE b\.user_id=\$1 ORDER BY b\.name/);
});

test('PageSpeed catalog, reports and resumable batches are scoped to the active Blogger', async () => {
  const source = await readFile(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');
  assert.match(source, /JOIN editorial_selected_blogs selected ON selected\.user_id=b\.user_id AND selected\.blog_id=b\.blog_id/);
  assert.match(source, /JOIN editorial_selected_blogs selected ON selected\.user_id=b\.user_id AND selected\.blog_id=b\.id/);
  assert.match(source, /FROM pagespeed_batches b[\s\S]*?JOIN editorial_selected_blogs selected/);
  assert.match(source, /FROM blogs b[\s\S]*?JOIN editorial_selected_blogs selected/);
});

test('GA4 property mapping and pageview refresh use only the active Blogger', async () => {
  const source = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(source, /SELECT b\.id,b\.name,b\.url,b\.ga4_property_id FROM blogs b[\s\S]*?JOIN editorial_selected_blogs selected/);
  assert.match(source, /UPDATE blogs SET ga4_property_id=\$1 WHERE id=\$2 AND user_id=\$3[\s\S]*?id=\(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$3 LIMIT 1\)/);
  assert.match(source, /SELECT b\.ga4_property_id FROM blogs b[\s\S]*?JOIN editorial_selected_blogs selected/);
});


test('indexing recovery cron and AdSense safe-mode settings only run for the active Blogger', async () => {
  const source = await readFile(new URL('../src/indexing-recovery.js', import.meta.url), 'utf8');
  assert.match(source, /JOIN editorial_selected_blogs selected ON selected\.user_id=s\.user_id AND selected\.blog_id=s\.blog_id/);
  assert.match(source, /JOIN editorial_selected_blogs selected ON selected\.user_id=b\.user_id AND selected\.blog_id=b\.id/);
});

test('Blogger native settings diagnostics use the active blog selection', async () => {
  const source = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(source, /SELECT b\.id,b\.blogger_blog_id,b\.name,b\.url FROM blogs b[\s\S]*?JOIN editorial_selected_blogs selected/);
});
