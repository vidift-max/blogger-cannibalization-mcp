import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Editorial Center APIs return and accept only the persisted active Blogger', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("router.get('/integrations/corrections/blogs'");
  const end = routes.indexOf('// Read-only on-page SEO audit', start);
  const block = routes.slice(start, end);
  assert.ok(block.includes('FROM editorial_selected_blogs selected'));
  assert.ok(block.includes('selected.user_id=$1'));
  assert.ok(block.includes("error: 'blog_not_selected'"));
  assert.ok(block.includes('editorial_selected_blogs selected'));
  assert.ok(block.includes('b.id=selected.blog_id'));
  assert.ok(block.includes('b.user_id=selected.user_id'));
});

test('cannibalization examination compares articles and pages from the active blog only', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("'/blogs/:blogId/analyze'");
  const end = routes.indexOf('DOWNLOAD DE TODOS OS ARTIGOS', start);
  const block = routes.slice(start, end);
  assert.ok(block.includes('JOIN editorial_selected_blogs'));
  assert.ok(block.includes("SELECT 'article:'||p.id::text"));
  assert.ok(block.includes("SELECT 'page:'||pg.id::text"));
  assert.ok(block.includes('FROM posts p'));
  assert.ok(block.includes('FROM pages pg'));
  assert.ok(block.includes('const articleDocuments = documents.filter(item => item.contentType === \'article\')'));
  assert.ok(block.includes('articles: articleDocuments'));
  assert.ok(block.includes('pages: pageDocuments'));
  assert.ok(block.includes('map(({ id, title, url, problems }) => ({ id, title, url, problems }))'));
  assert.ok(block.includes('relatedArticle:'));
  assert.ok(block.includes('posts: articleDocuments.length'));
  assert.ok(block.includes('Similaridade textual é um indício'));
});

test('Editorial Center displays cannibalization findings and never marks unverified findings green', async () => {
  const [script, visuals, html] = await Promise.all([
    read('../public/corrections-center.js'),
    read('../public/issue-visuals.js'),
    read('../public/corrections-center.html')
  ]);
  assert.ok(script.includes('sources.cannibalization'));
  assert.ok(script.includes('Análise de canibalização'));
  assert.ok(script.includes("state:lifecycleState"));
  assert.ok(script.includes("const lifecycleState='pending'"), 'an active finding cannot turn green');
  assert.ok(script.includes("state:'resolved'"), 'only the separate verified-history list may be green');
  assert.ok(visuals.includes("normalized === 'resolved' ? 'Problema corrigido e verificado'"));
  assert.ok(html.includes('id="runCannibalization"'));
  assert.ok(html.includes('id="runSeo"'));
});

test('creation stays outside the Editorial Center navigation', async () => {
  const [shell, creation, center] = await Promise.all([
    read('../public/blogger-shell.js'),
    read('../public/editorial-create.html'),
    read('../public/corrections-center.html')
  ]);
  assert.ok(shell.includes('Central Editorial'));
  assert.ok(shell.includes('/corrections-center.html'));
  assert.ok(creation.includes('Criação inteligente de artigos e páginas'));
  assert.ok(creation.includes('CENTRAL EDITORIAL'));
  assert.ok(creation.includes('<h1>Criação inteligente de artigos e páginas</h1>'));
  assert.ok(center.includes('Central Editorial'));
});

test('Editorial Center invokes the real active-blog SEO audit endpoint and limits initial display', async () => {
  const [script, html, routes] = await Promise.all([
    read('../public/corrections-center.js'),
    read('../public/corrections-center.html'),
    read('../src/routes.js')
  ]);
  assert.ok(script.includes("fetch('/api/audit/on-page'"));
  assert.ok(!script.includes('/api/integrations/search-console/on-page-audit'));
  assert.ok(routes.includes("router.post('/audit/on-page'"));
  assert.ok(script.includes('visible.slice(0,5)'));
  assert.ok(html.includes('id="showAllIssues"'));
});

test('Editorial Center displays bounded source snippets and calls the correct SEO audit route', async () => {
  const script = await read('../public/corrections-center.js');
  assert.ok(script.includes('evidence:issue.evidence||[]'));
  assert.ok(script.includes("snippet.className='evidence-snippet'"));
  assert.ok(script.includes('snippet.textContent=entry.snippet'));
  assert.ok(script.includes("fetch('/api/audit/on-page'"));
});

test('cannibalization endpoint accepts positive numeric local blog IDs', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("'/blogs/:blogId/analyze'");
  const end = routes.indexOf('DOWNLOAD DE TODOS OS ARTIGOS', start);
  const block = routes.slice(start, end);
  assert.match(block, /if \(!\/\^\[1-9\]\\d\*\$\//);
  assert.ok(!block.includes('\\\\d*'), 'the regex must not match a literal backslash-d');
});


test('cannibalization risk is mapped to the correct editorial priority and includes page documents', async () => {
  const script = await read('../public/corrections-center.js');
  assert.ok(script.includes("priority:String(pair.risk||'').toUpperCase()==='HIGH'||pair.classification==='canibalizacao_provavel'?'high':'medium'"));
  assert.ok(script.includes("s.cannibalization?'canibalização':'canibalização ainda não executada'"));
  assert.ok(script.includes('Comparando artigos e páginas do único blog ativo.'));
  assert.ok(script.includes("String(document.id).startsWith('page:')?'page':'article'"));
});


test('article proposal detail and rejection are restricted to the currently selected Blogger', async () => {
  const source = await read('../src/zip-import.js');
  const detail = source.slice(source.indexOf("'/proposals/:id'"), source.indexOf("'/proposals/:id/reject'"));
  const reject = source.slice(source.indexOf("'/proposals/:id/reject'"));
  assert.ok(detail.includes('JOIN editorial_selected_blogs selected'));
  assert.ok(detail.includes('selected.user_id=p.user_id AND selected.blog_id=p.blog_id'));
  assert.ok(reject.includes('JOIN editorial_selected_blogs selected'));
  assert.ok(reject.includes('pb.post_id=p.id'));
});


test('on-page audit rejects blogs outside the authenticated user active selection before reading content', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("router.post('/audit/on-page'");
  const end = routes.indexOf("router.post('/pages/:pageId/labels'", start);
  const block = routes.slice(start, end);
  assert.ok(block.includes('currentUser, requireCsrf'));
  assert.ok(block.includes('JOIN editorial_selected_blogs selected'));
  assert.ok(block.includes('selected.user_id=b.user_id AND selected.blog_id=b.id'));
  assert.ok(block.includes('WHERE b.id=$1 AND b.user_id=$2'));
  assert.ok(block.includes("error: 'blog_not_selected'"));
  assert.ok(block.includes("error: 'blog_not_found'"));
  assert.ok(block.includes('FROM posts WHERE user_id=$1 AND blog_id=$2'));
  assert.ok(block.includes('FROM pages WHERE user_id=$1 AND blog_id=$2'));
  assert.ok(block.indexOf('JOIN editorial_selected_blogs') < block.indexOf('FROM posts WHERE'));
  assert.ok(block.includes('readOnly: true'));
});


test('Editorial Center routes static-page findings to the matching individual page editor', async () => {
  const [center, pageEditor] = await Promise.all([
    read('../public/corrections-center.js'),
    read('../public/page-corrections.html')
  ]);
  assert.ok(center.includes("if(item.contentType==='page')"));
  assert.ok(center.includes("target.searchParams.set('blogId',blogSelect.value)"));
  assert.ok(center.includes("target.searchParams.set('pageId',String(item.id))"));
  assert.ok(center.includes("target.searchParams.set('pageUrl',item.url)"));
  assert.ok(center.includes("editor.textContent='Abrir correção individual desta página'"));
  assert.ok(pageEditor.includes("pageParams.get('pageId')"));
  assert.ok(pageEditor.includes("pages.find(p=>String(p.id)===requestedPageId)"));
  assert.ok(pageEditor.includes("pageParams.get('pageUrl')"));
  assert.ok(pageEditor.includes("pages.find(p=>p.url===requestedUrl)"));
  assert.ok(pageEditor.includes("$('page').value=String(requestedPage.id)"));
});


test('Editorial Center no longer creates correction batches and keeps individual page correction routing', async () => {
  const script = await read('../public/corrections-center.js');
  assert.ok(!script.includes('createReviewBatch'));
  assert.ok(!script.includes('/prepare-batch'));
  assert.ok(!script.includes('correction-batches'));
  assert.ok(script.includes("if(item.contentType==='page')"));
  assert.ok(script.includes("target.searchParams.set('pageId',String(item.id))"));
  assert.ok(script.includes("target.searchParams.set('pageUrl',item.url)"));
  assert.ok(script.includes("editor.textContent='Abrir correção individual desta página'"));
});


test('shared Blogger feed export cannot load content from an inactive blog', async () => {
  const routes = await read('../src/routes.js');
  const start = routes.indexOf("'/blogs/:blogId/share-feed'");
  const end = routes.indexOf('feed_prepared_for_sharing', start);
  const handler = routes.slice(start, end);
  assert.match(handler, /JOIN editorial_selected_blogs selected/);
  assert.match(handler, /selected\.blog_id=b\.id/);
  assert.match(handler, /WHERE b\.id=\$1 AND b\.user_id=\$2/);
});


test('article findings open the exact article report instead of an unfiltered audit list',async()=>{
 const [center,audit]=await Promise.all([read('../public/corrections-center.js'),read('../public/professional-audit.html')]);
 assert.match(center,/correctionTarget\.searchParams\.set\('postUrl',item\.url\)/);
 assert.match(center,/target\.searchParams\.set\('postUrl',item\.url\)/);
 assert.match(audit,/const postUrl=params\.get\('postUrl'\)\|\|''/);
 assert.match(audit,/allDocs\.filter\(item=>item\.contentType==='article'&&item\.url===postUrl\)/);
 assert.match(audit,/não está presente no relatório salvo deste blog/);
});


test('article and page catalog rows show lifecycle markers only for pending or verified issue records',async()=>{
 const [catalog,articles,pages]=await Promise.all([read('../public/catalog.js'),read('../public/articles.html'),read('../public/pages.html')]);
 assert.match(catalog,/api\('\/blogs\/'\+encodeURIComponent\(blogId\)\+'\/issues'\)/);
 assert.match(catalog,/issue\.document_type===documentType/);
 assert.match(catalog,/String\(issue\.document_id\)===String\(item\.id\)/);
 assert.match(catalog,/issue\.state==='pending'/);
 assert.match(catalog,/issue\.state==='resolved'&&Boolean\(issue\.verified_at\)/);
 assert.match(catalog,/BloggerIssueVisuals\.mark\(titleWrap/);
 assert.match(articles,/issue-visuals\.js/);
 assert.match(pages,/issue-visuals\.js/);
});


test('article deep links prefer stable post IDs while retaining URL fallback',async()=>{
 const [center,audit,catalog]=await Promise.all([read('../public/corrections-center.js'),read('../public/professional-audit.html'),read('../public/catalog.js')]);
 assert.match(center,/searchParams\.set\('postId',String\(item\.id\)\)/);
 assert.match(audit,/const postId=params\.get\('postId'\)\|\|''/);
 assert.match(audit,/postId\?allDocs\.filter\(item=>item\.contentType==='article'&&String\(item\.id\)===postId\)/);
 assert.match(audit,/postUrl\?allDocs\.filter/);
 assert.match(catalog,/postId='\+encodeURIComponent\(item\.id\)/);
});


test('article and page catalogs explain the shared red and verified-green issue markers',async()=>{
 const [articles,pages]=await Promise.all([read('../public/articles.html'),read('../public/pages.html')]);
 for(const html of [articles,pages]){
  assert.match(html,/Indicador vermelho piscando: alerta pendente/);
  assert.match(html,/Indicador verde: problema resolvido e confirmado por nova auditoria/);
  assert.match(html,/Toque no indicador para ver os detalhes/);
 }
});


test('catalog keeps listing content if issue history is unavailable and reports the limitation',async()=>{
 const catalog=await read('../public/catalog.js');
 assert.match(catalog,/api\('\/blogs\/'\+encodeURIComponent\(blogId\)\+'\/issues'\)\.then\(data=>\(\{data\}\)\)\.catch\(error=>\(\{error\}\)\)/);
 assert.match(catalog,/issueStatesResult\.error \? ' Alertas editoriais indisponíveis nesta atualização:/);
 assert.match(catalog,/issueStatesResult\.data\?\.truncated/);
});


test('manual SEO audit clients rely on the server-enforced live sync and avoid duplicate Blogger scans',async()=>{
 const [catalog,center,routes]=await Promise.all([
  read('../public/catalog.js'),read('../public/corrections-center.js'),read('../src/routes.js')
 ]);
 assert.ok(!catalog.includes("api('/blogs/'+encodeURIComponent(blogId)+'/sync'"));
 assert.ok(!center.includes("+'/sync'"));
 assert.ok(catalog.includes("api('/audit/on-page'"));
 assert.ok(center.includes("fetch('/api/audit/on-page'"));
 const start=routes.indexOf("router.post('/audit/on-page'");
 const end=routes.indexOf("router.post('/pages/:pageId/labels'",start);
 const block=routes.slice(start,end);
 const sync=block.indexOf('await refreshBloggerCatalog(req.user.id,owned.rows[0].blogger_blog_id)');
 const articleReadIndex=block.indexOf('FROM posts WHERE user_id=$1 AND blog_id=$2');
 const pageReadIndex=block.indexOf('FROM pages WHERE user_id=$1 AND blog_id=$2');
 assert.ok(sync>=0&&articleReadIndex>sync&&pageReadIndex>sync);
 assert.match(block,/syncedBlog\.status!=='success'/);
});

