import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('SEO Intelligence and original Blogger menus are separate, ordered and tablet-friendly', async () => {
  const shell = await read('../public/blogger-shell.js');
  const labels = ['Visão geral','Artigos','Páginas','Central Editorial','Tema','Configurações'];
  let previous = -1;
  for (const label of labels) {
    const index = shell.indexOf("label:'" + label + "'");
    assert.ok(index > previous, 'missing or misordered SEO menu item: ' + label);
    previous = index;
  }
  for (const label of ['Criação com Claude','Biblioteca de arquiteturas','Histórico de rascunhos']) {
    assert.ok(shell.includes(label), 'missing Editorial Central submenu: ' + label);
  }
  assert.ok(shell.includes('Painel Blogger original'));
  assert.ok(shell.includes('Artigos · SEO') === false, 'SEO workspace retains concise Artigos label under its own heading');
  assert.ok(shell.includes("label:'Artigos',icon:'▤',match:p=>p==='/articles.html'"));
  assert.ok(shell.includes("label:'Páginas',icon:'▧',match:p=>p==='/pages.html'"));
  assert.ok(shell.includes("window.open(link.href,'bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"), 'native destinations must reuse one Blogger tab');
  assert.ok(shell.includes('data-bc-original-link aria-disabled="true"'), 'native links stay disabled until the active blog is resolved');
  assert.ok(shell.includes('Áreas originais do Blogger'));
  assert.ok(shell.includes('bc-nav-divider'));
  const nativeOrder = ['Artigos','Estatísticas','Comentários','Ganhos','Páginas','Esquema e gadgets','Tema','HTML/XML raiz','Configurações','Ver blog'];
  const nativeStart = shell.indexOf("const nativeItems = [");
  const nativeEnd = shell.indexOf("const shell=", nativeStart);
  const native = shell.slice(nativeStart, nativeEnd);
  previous = -1;
  for (const label of nativeOrder) {
    const index = native.indexOf("label:'" + label + "'");
    assert.ok(index > previous, 'missing or misordered original Blogger item: ' + label);
    previous = index;
  }
  for (const route of ['posts','stats','comments','earnings','pages','layout','theme','settings','theme-html']) {
    assert.ok(native.includes("bloggerRoute:'" + route + "'"), 'missing native Blogger route: ' + route);
  }
  assert.ok(shell.includes('/api/integrations/corrections/blogs'));
  assert.ok(shell.includes('data.selectedBlogId'));
  assert.ok(!shell.includes("fetch('/api/blogs'"), 'navigation must not refresh the full Blogger account catalog');
  assert.ok(shell.includes("document.querySelectorAll('[data-bc-blogger-route]')"));
  assert.ok(shell.includes("submenu:[{href:'#',label:'HTML/XML raiz'"), 'HTML/XML editor belongs under Theme, not as a primary Blogger section');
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
  const index = await read('../public/index.html');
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

test('overview replaces cross-blog comparison with an active-blog cannibalization exam', async () => {
  const index = await read('../public/index.html');
  assert.ok(index.includes('id="cannibalizationExam"'));
  assert.ok(index.includes('id="runCannibalizationExam"'));
  assert.ok(index.includes('Examinar blog ativo'));
  assert.ok(index.includes("document.querySelector('#activeBlogSelect').value"));
  assert.ok(index.includes("'/blogs/'+encodeURIComponent(blogId)+'/analyze'"));
  assert.ok(!index.includes('crossBlogSection'));
  assert.ok(!index.includes('/analysis/cross-blog'));
  assert.ok(index.includes('sem sua aprovação explícita'));
});


test('theme page exposes layout/gadgets and root HTML/XML without pretending the Blogger API can edit them', async () => {
  const [theme, shell] = await Promise.all([
    read('../public/theme.html'),
    read('../public/blogger-shell.js')
  ]);
  assert.ok(theme.includes('id="layout"'));
  assert.ok(theme.includes('Esquema do Blogger e gadgets'));
  assert.ok(theme.includes('id="html-root"'));
  assert.ok(theme.includes('HTML/XML raiz do tema'));
  assert.ok(theme.includes('não oferece operações completas'));
  assert.ok(theme.includes('Nenhuma alteração no tema'));
  assert.ok(theme.includes('id="themeXmlInput"'));
  assert.ok(theme.includes('data-bc-blogger-route="layout"'));
  assert.ok(theme.includes('data-bc-blogger-route="theme-html"'));
  assert.ok(shell.includes("document.querySelectorAll('[data-bc-blogger-route]')"));
  assert.ok(theme.includes('id="runThemeAudit"'));
  assert.ok(theme.includes('type="module" src="/theme-audit.js"'));
  assert.ok(theme.includes('não é enviado ao servidor'));
});


test('original Blogger panel routes every native area to the selected Blogger', async () => {
  const shell = await read('../public/blogger-shell.js');
  for (const route of ['posts','stats','comments','earnings','pages','layout','theme','settings','theme-html']) {
    assert.ok(shell.includes("bloggerRoute:'" + route + "'"), 'missing Blogger-native shortcut: ' + route);
  }
  assert.ok(shell.includes("posts:'posts'"));
  assert.ok(shell.includes("stats:'stats/week'"));
  assert.ok(shell.includes("comments:'comments'"));
  assert.ok(shell.includes("earnings:'earnings'"));
  assert.ok(shell.includes("theme:'themes'"));
  assert.ok(shell.includes("'theme-html':'themes/edit'"));
  assert.ok(shell.includes("data-bc-blogger-route"));
  assert.ok(shell.includes("label:'Configurações'"));
  assert.ok(shell.includes("label:'Ver blog'"));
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

test('original Blogger panel offers one centralized sign-in and explains return to the native menu', async () => {
  const shell = await read('../public/blogger-shell.js');
  const css = await read('../public/blogger-shell.css');
  assert.ok(shell.includes('data-bc-blogger-login'));
  assert.ok(shell.includes('Entrar no Blogger'));
  assert.ok(shell.includes("window.open('https://www.blogger.com/','bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes')"));
  assert.ok(shell.includes('volte'));
  assert.ok(shell.includes('bloggerLoginStatus'));
  assert.ok(shell.includes('Permita pop-ups'));
  assert.ok(shell.includes("window.open(link.href,'bloggerOriginal')"), 'all native sections must reuse the same Blogger tab');
  assert.match(css, /\.bc-blogger-login-button/);
  assert.match(css, /\.bc-blogger-login-help/);
});
