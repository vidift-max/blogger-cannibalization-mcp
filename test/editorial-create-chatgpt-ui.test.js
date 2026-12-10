import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('editorial creation screen presents Claude first and ChatGPT research second', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const claude = html.indexOf('id="claudePrompt"');
  const chatgpt = html.indexOf('id="chatgptPrompt"');
  assert.ok(claude >= 0 && chatgpt > claude);
  for (const id of ['researchDateMode', 'researchDate', 'researchLanguage', 'researchCategory', 'researchContentType', 'researchMarket', 'generateChatGptPrompt']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /PROMPT FINAL PARA CLAUDE|ChatGPT/);
  assert.match(html, /Antes de copiar o prompt: ative o Monitoramento automático do feed/);
  assert.match(html, /id="feedMonitorStatus"/);
  assert.match(html, /id="enableFeedMonitor"/);
  assert.ok(html.indexOf('id="htmlArchitectureSource"') < html.indexOf('id="claudePrompt"'));
  assert.match(html, /Salvar arquitetura reutilizável/);
  assert.match(html, /somente a estrutura HTML/);
});


test('editorial preview offers mobile tablet and desktop viewport controls', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  for (const id of ['previewMobile', 'previewTablet', 'previewDesktop']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(script, /setPreviewViewport\(390, 'previewMobile'\)/);
  assert.match(script, /setPreviewViewport\(768, 'previewTablet'\)/);
  assert.match(script, /setPreviewViewport\(null, 'previewDesktop'\)/);
});


test('isolated preview declares viewport and responsive overflow protections', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /name="viewport" content="width=device-width,initial-scale=1"/);
  assert.match(script, /overflow-x:hidden/);
  assert.match(script, /max-width:100%;height:auto/);
  assert.match(script, /@media\(max-width:640px\)/);
  assert.match(script, /preview\.globalCss/);
  assert.doesNotMatch(script, /preview\.globalJs/);
});


test('global asset section prepares one Claude task for shared CSS and JavaScript', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  for (const id of ['prepareGlobalAssetsPrompt', 'globalAssetsClaudePrompt', 'copyGlobalAssetsPrompt', 'globalAssetsPromptStatus']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(script, /nove blogs conectados/);
  assert.match(script, /não gere novamente CSS\/JS em cada conteúdo/);
  assert.match(script, /GLOBAL_CSS/);
  assert.match(script, /GLOBAL_JAVASCRIPT/);
  assert.match(script, /activeArchitectureSummary/);
});


test('private draft exposes a separate manual Blogger export for HTML, global CSS and global JS', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  for (const id of ['exportEditorialDraft', 'editorialExportPanel', 'exportHtml', 'exportCss', 'exportJs']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(script, /\/editorial\/drafts\/.*\/export/);
  assert.match(script, /data-copy-export/);
  assert.match(html, /instalar uma única vez no tema compartilhado/);
  assert.match(html, /Nada é publicado automaticamente/);
});

test('ChatGPT prompt flow checks and can enable automatic feed monitoring before research', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /refreshFeedMonitor/);
  assert.match(script, /'\/blogs\/'/);
  assert.match(script, /'\/feed-monitor'/);
  assert.match(script, /enabled: true/);
  assert.match(script, /Monitoramento automático ATIVADO/);
  assert.match(script, /confirme que o Monitoramento automático do feed está ativado/);
});


test('feed monitoring covers synchronized Blogger articles and pages on enable and single-blog sync', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(routes, /SELECT id,title,url,content_html,content_text,'article' AS document_type\s+FROM posts/);
  assert.match(routes, /SELECT id,title,url,content_html,content_text,'page' AS document_type\s+FROM pages/);
  assert.match(routes, /const analysisDocuments = documents\.rows\.map/);
  assert.match(routes, /document_type \+ ':' \+ String\(item\.id\)/);
  assert.match(routes, /const findings = analyzePosts\(analysisDocuments\)/);
  assert.match(routes, /const feedChecks = Number\(result\.failed_blogs \|\| 0\) === 0 \? await runEnabledFeedChecks\(req\.user\.id, blogId\)/);
  assert.match(routes, /const feedChecks = Number\(result\.failed_blogs \|\| 0\) === 0\s*\? await runEnabledFeedChecks\(req\.user\.id, activeBlogId\)/);
});

test('Claude package gate treats a latest disabled monitoring event as not enabled', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /CASE WHEN setting\.event_type='feed_monitoring_enabled' THEN setting\.created_at ELSE NULL END AS enabled_at/);
  assert.match(handler, /event_type IN \('feed_monitoring_enabled','feed_monitoring_disabled'\)/);
});

test('Claude package endpoint enforces completed feed monitoring for the selected active Blogger server-side', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /editorial_feed_monitoring_not_ready/);
  assert.match(handler, /monitoringReady/);
  assert.match(handler, /readiness\.expected_blogs/);
  assert.match(handler, /WHERE b\.user_id=\$1 AND b\.is_active=TRUE/);
  assert.match(handler, /feed_monitoring_enabled/);
  assert.match(handler, /feed_monitoring_disabled/);
  assert.match(handler, /feed_monitoring_check/);
  assert.match(handler, /checked_at/);
  assert.match(handler, /totalDocuments/);
  assert.ok(handler.indexOf('editorial_feed_monitoring_not_ready') < handler.indexOf('const corpusResult'));
});

test('ChatGPT prompt generation and copying are blocked until feed monitoring is active', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /let knownBlogs = \[\]/);
  assert.match(script, /feedMonitorReady = false/);
  assert.match(script, /item\.state\.lastCheck\?\.created_at/);
  assert.match(script, /checkedAt < changedAt/);
  assert.match(script, /knownBlogs/);
  assert.match(script, /recomendação automática exige monitoramento do Blogger selecionado/i);
  assert.match(script, /if \(!await refreshFeedMonitor\(\)\) throw new Error/);
  assert.match(script, /Cópia bloqueada: ative o monitoramento/);
  assert.match(script, /\$\('generateChatGptPrompt'\)\.disabled = !feedMonitorReady/);
});


test('articles and pages catalogs expose the Blogger-style orange floating create button with the correct content type', async () => {
  const articles = await readFile(new URL('../public/articles.html', import.meta.url), 'utf8');
  const pages = await readFile(new URL('../public/pages.html', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../public/editorial-create.css', import.meta.url), 'utf8');
  const createScript = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(articles, /class="catalog-create-fab" href="\/editorial-create\.html\?type=article"/);
  assert.match(articles, /aria-label="Criar novo artigo"/);
  assert.match(pages, /class="catalog-create-fab" href="\/editorial-create\.html\?type=page"/);
  assert.match(pages, /aria-label="Criar nova página"/);
  assert.equal((articles.match(/catalog-create-fab/g) || []).length, 1);
  assert.equal((pages.match(/catalog-create-fab/g) || []).length, 1);
  assert.match(styles, /background:#ff5722/);
  assert.match(styles, /position:fixed/);
  assert.match(styles, /env\(safe-area-inset-bottom/);
  assert.match(styles, /:focus-visible/);
  assert.match(createScript, /new URLSearchParams\(window\.location\.search\)\.get\('type'\)/);
  assert.match(createScript, /\$\('contentType'\)\.value = requestedType/);
});
