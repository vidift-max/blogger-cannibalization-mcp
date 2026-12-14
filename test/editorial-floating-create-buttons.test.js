import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('article and page catalogs expose accessible Blogger-style floating create actions', async () => {
  const [articles, pages, styles] = await Promise.all([
    read('../public/articles.html'), read('../public/pages.html'), read('../public/editorial-create.css')
  ]);
  assert.match(articles, /class="catalog-create-fab" href="\/editorial-create\.html\?type=article" aria-label="Criar novo artigo"/);
  assert.match(pages, /class="catalog-create-fab" href="\/editorial-create\.html\?type=page" aria-label="Criar nova página"/);
  assert.match(articles, /href="\/editorial-create\.css"/);
  assert.match(pages, /href="\/editorial-create\.css"/);
  assert.match(styles, /\.catalog-create-fab\s*\{[^}]*position:fixed/s);
  assert.match(styles, /background:#ff5722/);
  assert.match(styles, /env\(safe-area-inset-bottom/);
  assert.match(styles, /:focus-visible/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
});
