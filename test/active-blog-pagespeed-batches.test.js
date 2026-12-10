import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/pagespeed-routes.js', import.meta.url), 'utf8');

test('PageSpeed batch detail and latest queries exclude inactive Bloggers', () => {
  assert.match(source, /FROM pagespeed_batches b\s+JOIN blogs blog ON blog\.id=b\.blog_id AND blog\.user_id=b\.user_id AND blog\.is_active=TRUE\s+WHERE b\.id=\$1 AND b\.user_id=\$2/);
});

test('PageSpeed batch step refuses to process a batch from an inactive Blogger', () => {
  assert.match(source, /SELECT pb\.id,pb\.blog_id FROM pagespeed_batches pb\s+JOIN blogs b ON b\.id=pb\.blog_id AND b\.user_id=pb\.user_id AND b\.is_active=TRUE\s+WHERE pb\.id=\$1 AND pb\.user_id=\$2/);
});

test('PageSpeed retry-failed rejects batches belonging to inactive Bloggers', () => {
  const start = source.indexOf("'/integrations/pagespeed/batches/:id/retry-failed'");
  const end = source.indexOf('\n  });', start);
  assert.notEqual(start, -1);
  const route = source.slice(start, end);
  assert.match(route, /JOIN blogs b ON b\.id=pb\.blog_id AND b\.user_id=pb\.user_id AND b\.is_active=TRUE/);
  assert.match(route, /if \(!owned\.rowCount\)/);
  assert.ok(route.indexOf('if (!owned.rowCount)') < route.indexOf('UPDATE pagespeed_batch_items'));
});
