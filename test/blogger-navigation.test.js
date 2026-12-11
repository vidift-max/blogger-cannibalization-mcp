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
  assert.ok(articles.includes('data-catalog-type="articles"'));
  assert.ok(pages.includes('data-catalog-type="pages"'));
  assert.ok(script.includes("'/catalog?'"));
});

test('advanced SEO tools are grouped in settings, not primary navigation', async () => {
  const [shell, settings] = await Promise.all([
    read('../public/blogger-shell.js'),
    read('../public/settings.html')
  ]);
  assert.ok(!shell.includes("label:'Análise SEO'"));
  assert.ok(!shell.includes("label:'Lotes de correção'"));
  assert.ok(settings.includes('Análise SEO'));
  assert.ok(settings.includes('Lotes de correção'));
  assert.ok(settings.includes('Propostas e backups'));
});

test('overview exposes nine-blog sync metrics without auto-publishing', async () => {
  const index = await read('../public/index.html');
  for (const id of ['overviewBlogs', 'overviewArticles', 'overviewPages', 'overviewLastSync']) {
    assert.ok(index.includes(id), `missing overview metric: ${id}`);
  }
  assert.ok(index.includes('/blogs/sync-all'));
  assert.ok(index.includes('Nenhum artigo foi publicado'));
});

test('settings reports MCP readiness without exposing credentials', async () => {
  const [settings, script] = await Promise.all([
    read('../public/settings.html'),
    read('../public/settings.js')
  ]);
  assert.ok(settings.includes('settings.js'));
  assert.ok(script.includes('/mcp/health'));
  assert.ok(script.includes('/oauth/settings'));
  assert.ok(script.includes('loadMcpSettings'));
  assert.ok(script.includes('data.configured'));
  assert.ok(!script.includes('MCP_EDITORIAL_TOKEN'));
  assert.ok(!script.includes('MCP_EDITORIAL_USER_ID'));
  assert.ok(settings.includes('EDITORIAL_SYNC_URL'));
  assert.ok(settings.includes('EDITORIAL_SYNC_TOKEN'));
});

test('public dashboard no longer exposes development database migration controls', async () => {
  const index = await read('../public/index.html');
  assert.ok(!index.includes('apply-migration'));
  assert.ok(!index.includes('migration-card'));
  assert.ok(!index.includes('Aplicar migração editorial'));
});


test('Blogger-style floating create action offers article and page and preserves selected blog', async () => {
  const shell = await read('../public/blogger-shell.js');
  const create = await read('../public/editorial-create.js');
  const css = await read('../public/blogger-shell.css');
  assert.match(shell, /className='bc-fab-wrap'/);
  assert.match(shell, /class="bc-fab"[^>]*>\+/);
  assert.match(shell, /editorial-create\.html\?type=article/);
  assert.match(shell, /editorial-create\.html\?type=page/);
  assert.match(shell, /aria-expanded/);
  assert.match(shell, /closeFab=\(\)=>\{[^}]*aria-label','Criar conteúdo'/);
  assert.match(shell, /aria-label',opening\?'Fechar opções de criação':'Criar conteúdo'/);
  assert.match(shell, /aria-controls="bcCreateMenu"/);
  assert.match(shell, /event\.key==='Escape'/);
  assert.match(shell, /destination\.searchParams\.set\('blogId',selectedBlog\.value\)/);
  assert.match(create, /get\('blogId'\)/);
  assert.match(create, /knownBlogs\.some\(blog => String\(blog\.id\) === requestedBlogId\)/);
  assert.match(create, /get\('type'\)/);
  assert.match(css, /\.bc-fab-wrap\{position:fixed/);
  assert.match(css, /padding-bottom:96px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
