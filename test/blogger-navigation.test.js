import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('SEO Intelligence has separate Layout, Blogger settings, platform settings and a minimal original Blogger panel', async () => {
  const shell = await read('../public/blogger-shell.js');
  const labels = ['Visão geral','Artigos','Páginas','Central Editorial','Criação com Claude','Layout e Gadgets','Configurações do Blogger','Configurações da plataforma'];
  let previous = -1;
  for (const label of labels) { const index = shell.indexOf("label:'" + label + "'"); assert.ok(index > previous, 'missing or misordered menu item: ' + label); previous = index; }
  for (const label of ['Biblioteca de arquiteturas','Histórico de rascunhos']) assert.ok(shell.includes(label));
  assert.match(shell, /href:'\/corrections-center\.html',label:'Central Editorial'/);
  assert.match(shell, /href:'\/editorial-create\.html',label:'Criação com Claude'/);
  assert.ok(!shell.includes("href:'/editorial-create.html',label:'Central Editorial'"));
  assert.ok(shell.includes('Painel Blogger original'));
  assert.ok(shell.includes("label:'Artigos',icon:'▤',navClass:'bc-blogger-orange-button',external:true,bloggerRoute:'posts'"));
  assert.ok(shell.includes("label:'Páginas',icon:'▧',navClass:'bc-blogger-orange-button',external:true,bloggerRoute:'pages'"));
  assert.ok(shell.includes("label:'Entrar no Blogger'"));
  assert.ok(shell.includes("target=\"_blank\" rel=\"noopener noreferrer\""));
  for (const route of ['stats','comments','earnings','layout','theme','settings','theme-html','view-blog']) assert.ok(!shell.includes("bloggerRoute:'" + route + "'"));
  assert.ok(shell.includes('Áreas originais do Blogger'));
  assert.ok(shell.includes('bc-nav-divider'));
  assert.ok(shell.includes('data-bc-blogger-route'));
  const css = await read('../public/blogger-shell.css');
  assert.match(css, /grid-template-columns:minmax\(0,1fr\)/);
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

test('article and page catalogs refuse to auto-select or load every connected Blogger', async () => {
  const script = await read('../public/catalog.js');
  assert.match(script, /data\.selectedBlogId \? String\(data\.selectedBlogId\) : null/);
  assert.match(script, /if \(!activeBlog\)/);
  assert.match(script, /Nenhum blog ativo/);
  assert.match(script, /const blogId = selectedBlogId/);
});

test('advanced SEO tools are grouped in settings, not primary navigation', async () => {
  const [shell, settings] = await Promise.all([
    read('../public/blogger-shell.js'),
    read('../public/settings.html')
  ]);
  assert.ok(!shell.includes("label:'Análise SEO'"));
  assert.ok(!shell.includes("label:'Lotes de correção'"));
  assert.ok(settings.includes('Análise SEO'));
  assert.ok(!settings.includes('Lotes de correção'), 'batch workflow must be removed from settings');
  assert.ok(settings.includes('Propostas e backups'));
});

test('overview requires one active Blogger and limits dashboard metrics to that selection', async () => {
  const index = await read('../public/app.html');
  for (const id of ['overviewBlogs', 'overviewArticles', 'overviewPages', 'overviewLastSync']) {
    assert.ok(index.includes(id), `missing overview metric: ${id}`);
  }
  assert.ok(index.includes('id="activeBlogSelect"'));
  assert.ok(index.includes('id="activeBlogStatus"'));
  assert.ok(index.includes("api('/blogs/selected'"));
  assert.ok(!index.includes('sync-all'));
  assert.ok(index.includes('Somente este blog') || index.includes('somente este blog'));
  assert.ok(!index.includes('class="sync"'), 'overview must not offer per-blog sync buttons that load inactive blogs');
  assert.ok(!index.includes('class="select-active"'), 'blog switching must use the single active-blog selector');
  assert.ok(index.includes('Os demais blogs permanecem apenas na lista de seleção'));

});

test('settings reports MCP readiness without exposing credentials', async () => {
  const [settings, script] = await Promise.all([
    read('../public/settings.html'),
    read('../public/settings.js')
  ]);
  assert.ok(settings.includes('settings.js'));
  assert.ok(script.includes('/.well-known/oauth-authorization-server'));
  assert.ok(script.includes('/.well-known/oauth-protected-resource/mcp'));
  assert.ok(script.includes('/oauth/settings'));
  assert.ok(script.includes('loadMcpSettings'));
  assert.ok(script.includes('authorization.scopes_supported'));
  assert.ok(script.includes("authorization.scopes_supported?.includes('offline_access')"));
  assert.ok(!script.includes('/mcp/health'));
  assert.ok(!script.includes('data.configured'));
  assert.ok(!script.includes('MCP_EDITORIAL_TOKEN'));
  assert.ok(!script.includes('MCP_EDITORIAL_USER_ID'));
  assert.doesNotMatch(settings, /cross-blog-analysis\.html|Análise entre blogs/);
  assert.match(settings, /Worker Cloudflare/);
  assert.match(settings, /08:17 UTC/);
  assert.doesNotMatch(settings, /GitHub Actions|EDITORIAL_SYNC_URL|EDITORIAL_SYNC_TOKEN/);
});

test('public dashboard no longer exposes development database migration controls', async () => {
  const index = await read('../public/app.html');
  assert.ok(!index.includes('apply-migration'));
  assert.ok(!index.includes('migration-card'));
  assert.ok(!index.includes('Aplicar migração editorial'));
});


test('Blogger-style floating create action is scoped to article and page screens and preserves selected blog', async () => {
  const shell = await read('../public/blogger-shell.js');
  const create = await read('../public/editorial-create.js');
  const css = await read('../public/blogger-shell.css');
  assert.match(shell, /className='bc-fab-wrap'/);
  assert.match(shell, /class="bc-fab"[^>]*>\+/);
  assert.match(shell, /path === '\/articles\.html' \|\| path === '\/pages\.html'/);
  assert.match(shell, /path === '\/articles\.html' \? 'article' : 'page'/);
  assert.match(shell, /destination\.searchParams\.set\('type',createType\)/);
  assert.match(shell, /destination\.searchParams\.set\('blogId',selectedBlog\.value\)/);
  assert.match(create, /get\('blogId'\)/);
  assert.match(create, /knownBlogs\.some\(blog => String\(blog\.id\) === requestedBlogId\)/);
  assert.match(create, /get\('type'\)/);
  assert.match(css, /\.bc-fab-wrap\{position:fixed/);
  assert.match(css, /padding-bottom:96px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test('overview is only the compact blog-loading hub; cannibalization belongs to Central Editorial', async () => {
  const [index, shell] = await Promise.all([
    read('../public/app.html'),
    read('../public/blogger-shell.js')
  ]);
  assert.ok(index.includes('id="activeBlogSelect"'));
  assert.ok(index.includes('overviewArticles'));
  assert.ok(index.includes('overviewPages'));
  assert.ok(!index.includes('cannibalizationExam'));
  assert.ok(!index.includes('runCannibalizationExam'));
  assert.ok(!index.includes('/analyze'));
  assert.match(shell, /href:'\/corrections-center\.html',label:'Central Editorial'/);
});


test('Layout requires the Blogger XML before opening the architecture exam', async () => {
  const [theme, shell, workspace] = await Promise.all([read('../public/theme.html'),read('../public/blogger-shell.js'),read('../public/blogger-workspace.js')]);
  assert.ok(theme.includes('id="xml-required"'));
  assert.ok(theme.includes('Você não precisa saber o que é XML'));
  assert.ok(theme.includes('id="themeXmlFile"'));
  assert.ok(theme.includes('id="layout"'));
  assert.ok(theme.includes('setUnlocked(false)'));
  assert.ok(theme.includes('/api/integrations/blogger/theme-architecture'));
  assert.ok(theme.includes('id="themeArchitectureInventory"'));
  assert.ok(theme.includes('id="themeLayoutMap"'));
  assert.ok(theme.includes('id="themeGadgetRecommendations"'));
  assert.ok(theme.includes('id="gadgetInstallGuide"'));
  assert.ok(theme.includes('Envie uma captura de tela do Layout'));
  assert.ok(theme.includes('id="blogEditorialCategory"'));
  assert.ok(theme.includes('id="copyLayoutPrompt"'));
  assert.ok(shell.includes("label:'Layout e Gadgets'"));
  assert.ok(workspace.includes('bc-native-green-dot'));
});

test('original Blogger panel is limited to article/page inspection and official dashboard access', async () => {
  const shell = await read('../public/blogger-shell.js');
  const workspace = await read('../public/blogger-workspace.js');
  for (const route of ['posts','pages']) assert.ok(shell.includes("bloggerRoute:'" + route + "'"));
  for (const route of ['stats','comments','earnings','layout','theme','settings','theme-html','view-blog']) assert.ok(!shell.includes("bloggerRoute:'" + route + "'"));
  assert.ok(shell.includes("label:'Entrar no Blogger'"));
  assert.ok(shell.includes("target=\"_blank\" rel=\"noopener noreferrer\""));
  assert.ok(workspace.includes("posts: { title: 'Artigos'"));
  assert.ok(workspace.includes("pages: { title: 'Páginas'"));
  assert.ok(workspace.includes('bc-native-html-source'));
  assert.ok(workspace.includes('bc-native-green-dot'));
  assert.ok(!shell.includes('https://www.blogger.com/blog/'));
});

test('ZIP import and correction batch controls are removed from the direct Blogger editorial workflow', async () => {
  const [analysis, center, centerScript, settings] = await Promise.all([
    read('../public/analysis.html'),
    read('../public/corrections-center.html'),
    read('../public/corrections-center.js'),
    read('../public/settings.html')
  ]);
  for (const text of [analysis, center, centerScript, settings]) {
    assert.ok(!/Importar ZIP corrigido|Enviar ZIP e preparar correções|import-corrections|Lotes de correção|Lotes de artigos|createReviewBatch|createBatch|batch-controls|prepare-batch/i.test(text));
  }
  assert.ok(analysis.includes('Baixar todos os artigos'), 'read-only export remains available');
});

test('mobile menu clearly exposes the separated Blogger-native panel', async () => {
  const shell = await read('../public/blogger-shell.js');
  assert.ok(shell.includes('Painel Blogger original'));
  assert.ok(shell.includes('aria-label="Abrir menu com painel Blogger original"'));
  assert.ok(shell.includes('☰ Menu'));
});


test('analysis prepares a single article proposal and never routes to correction batches', async () => {
  const analysis = await read('../public/analysis.html');
  assert.ok(analysis.includes("'/api/posts/' + encodeURIComponent(postId) + '/generate'"));
  assert.ok(analysis.includes("'/api/posts/' + encodeURIComponent(postId) + '/proposals'"));
  assert.ok(analysis.includes("destination.searchParams.set('proposalId', proposalId)"));
  assert.ok(!/selectionCheckbox|batchActionStatus|updateBatchSelection|loadCorrectionBatches|prepare-batch|lotes de correção/i.test(analysis));
});

test('proposal review opens the requested individual proposal automatically', async () => {
  const proposals = await read('../public/proposals.html');
  assert.ok(proposals.includes("get('proposalId')"));
  assert.ok(proposals.includes('await openProposal(requestedProposalId)'));
  assert.ok(proposals.includes("history.replaceState({}, '', '/proposals.html')"));
});


test('inline browser scripts for analysis and proposal review parse successfully', async () => {
  const [analysis, proposals] = await Promise.all([
    read('../public/analysis.html'),
    read('../public/proposals.html')
  ]);
  for (const [name, html] of [['analysis', analysis], ['proposals', proposals]]) {
    const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
      .map(match => match[1].trim())
      .filter(Boolean);
    assert.ok(scripts.length, name + ' should contain an inline script');
    for (const source of scripts) assert.doesNotThrow(() => new vm.Script(source), name + ' inline script must parse');
  }
});


test('Blogger-native settings inventory is restricted to the persisted active blog', async () => {
  const [script, html] = await Promise.all([
    read('../public/blogger-settings.js'),
    read('../public/blogger-settings.html')
  ]);
  assert.ok(script.includes("request('/api/integrations/corrections/blogs')"));
  assert.ok(script.includes('data.selectedBlogId'));
  assert.ok(script.includes('select.disabled=true'));
  assert.ok(!script.includes("request('/api/blogs')"), 'native settings must not load the full blog catalog');
  assert.ok(html.includes('Blog ativo'));
});


test('article proposals can be manually revised in-platform before individual approval', async () => {
  const proposals = await read('../public/proposals.html');
  assert.ok(proposals.includes('id="corrected" spellcheck="false"'));
  assert.ok(proposals.includes('id="saveEditedProposal"'));
  assert.ok(proposals.includes("fetch('/api/posts/' + encodeURIComponent(currentProposal.post_id) + '/proposals'"));
  assert.ok(proposals.includes('await openProposal(result.proposal.id)'));
  assert.ok(proposals.includes('currentProposal.status !== \'pending\''));
});


test('global issue markers cover every visible finding and route to its individual correction safely', async () => {
  const [center, visuals] = await Promise.all([
    read('../public/corrections-center.js'),
    read('../public/issue-visuals.js')
  ]);
  assert.ok(!center.includes('markerCount<5'), 'there must be no five-marker cap');
  assert.ok(!center.includes('markerCount++'), 'marker rendering must not stop after five issues');
  assert.ok(center.includes("const lifecycleState='pending'"), 'a finding still present in the active report must remain red');
  assert.ok(center.includes("correctionTarget.searchParams.set('blogId',blogSelect.value)"));
  assert.ok(center.includes("correctionTarget.searchParams.set('pageUrl',item.url)"));
  assert.ok(center.includes("correctionUrl:correctionTarget.pathname+correctionTarget.search"));
  assert.ok(visuals.includes('.bc-issue-panel-correction'));
  assert.ok(visuals.includes('parsed.origin===location.origin'), 'correction action must remain same-origin');
});


test('Blogger-orange rectangular styling is restricted to the six approved navigation actions', async () => {
  const shell = await read('../public/blogger-shell.js');
  const css = await read('../public/blogger-shell.css');
  for (const label of ["label:'Visão geral'", "label:'Artigos'", "label:'Páginas'"]) {
    const start = shell.indexOf(label);
    assert.ok(start >= 0, 'missing navigation item ' + label);
    assert.ok(shell.slice(start, start + 180).includes("navClass:'bc-blogger-orange-button'"), 'primary action must use the orange button class: ' + label);
  }
  for (const route of ["bloggerRoute:'posts'", "bloggerRoute:'pages'", "label:'Entrar no Blogger'"]) {
    const start = shell.indexOf(route);
    assert.ok(start >= 0, 'missing original Blogger shortcut ' + route);
    assert.ok(shell.slice(start - 100, start + 180).includes("navClass:'bc-blogger-orange-button'"), 'original Blogger shortcut must use the orange button class: ' + route);
  }
  const editorial = shell.indexOf("label:'Central Editorial'");
  assert.ok(editorial >= 0);
  assert.ok(!shell.slice(editorial, editorial + 220).includes('bc-blogger-orange-button'), 'Central Editorial must retain its existing visual treatment');
  assert.match(css, /\.bc-nav a\.bc-blogger-orange-button\{[^}]*min-height:44px/);
  assert.match(css, /\.bc-nav a\.bc-blogger-orange-button:hover/);
  assert.match(css, /\.bc-nav a\.bc-blogger-orange-button:focus-visible/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.bc-nav a\.bc-blogger-orange-button/);
});
