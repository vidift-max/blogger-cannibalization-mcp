import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('primary navigation exposes exactly the five agreed Blogger areas', async () => {
  const shell = await read('../public/blogger-shell.js');
  const labels = ['Visão geral', 'Artigos', 'Páginas', 'Tema', 'Configurações'];
  for (const label of labels) assert.ok(shell.includes(`label:'${label}'`), `missing nav item: ${label}`);
  assert.equal((shell.match(/label:'/g) || []).length, 5);
});

test('articles and pages use distinct catalog types and screens', async () => {
  const [articles, pages, script] = await Promise.all([
    read('../public/articles.html'),
    read('../public/pages.html'),
    read('../public/catalog.js')
  ]);
  assert.match(articles, /data-catalog-type="articles"/);
  assert.match(pages, /data-catalog-type="pages"/);
  assert.match(script, /\\/catalog\\?/);
});

test('advanced SEO tools are grouped in settings, not primary navigation', async () => {
  const [shell, settings] = await Promise.all([
    read('../public/blogger-shell.js'),
    read('../public/settings.html')
  ]);
  assert.doesNotMatch(shell, /label:'Análise SEO'/);
  assert.doesNotMatch(shell, /label:'Lotes de correção'/);
  assert.match(settings, /Análise SEO/);
  assert.match(settings, /Lotes de correção/);
  assert.match(settings, /Propostas e backups/);
});

test('overview exposes nine-blog sync metrics without auto-publishing', async () => {
  const index = await read('../public/index.html');
  assert.match(index, /overviewBlogs/);
  assert.match(index, /overviewArticles/);
  assert.match(index, /overviewPages/);
  assert.match(index, /overviewLastSync/);
  assert.match(index, /blogs\\/sync-all/);
  assert.match(index, /Nenhum artigo foi publicado/);
});

test('public dashboard no longer exposes development database migration controls', async () => {
  const index = await read('../public/index.html');
  assert.doesNotMatch(index, /apply-migration|migration-card|Aplicar migração editorial/);
});
