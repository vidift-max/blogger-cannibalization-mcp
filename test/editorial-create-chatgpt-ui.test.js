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
  assert.match(script, /particulares desta conta/);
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
  assert.match(routes, /checks = await runEnabledFeedChecks\(req\.user\.id, req\.params\.blogId\)/);
});

test('Claude package gate treats a latest disabled monitoring event as not enabled', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /CASE WHEN setting\.event_type='feed_monitoring_enabled' THEN setting\.created_at ELSE NULL END AS enabled_at/);
  assert.match(handler, /event_type IN \('feed_monitoring_enabled','feed_monitoring_disabled'\)/);
});

test('Claude package endpoint enforces completed feed monitoring for all connected tenant blogs server-side', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /editorial_feed_monitoring_not_ready/);
  assert.match(handler, /monitoringReady/);
  assert.match(handler, /readiness\.expected_blogs/);
  assert.match(handler, /WHERE b\.user_id=\$1\s+ORDER BY b\.id/);
  assert.match(handler, /p\.blog_id IN \(SELECT id FROM blogs WHERE user_id=\$1\)/);
  assert.match(handler, /pg\.blog_id IN \(SELECT id FROM blogs WHERE user_id=\$1\)/);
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
  assert.match(script, /monitoramento do Blogger selecionado/i);
  assert.match(script, /const targets = selectedBlog ? [selectedBlog] : [];/);
  assert.match(script, /if \(!await refreshFeedMonitor\(\)\) throw new Error/);
  assert.match(script, /Cópia bloqueada: ative o monitoramento/);
  assert.match(script, /\$\('generateChatGptPrompt'\)\.disabled = !feedMonitorReady/);
});


test('provides a manual ChatGPT-to-Claude prompt handoff before the Claude JSON response', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  for (const id of ['chatgptClaudeHandoff', 'chatgptFinalClaudePrompt', 'copyChatgptFinalClaudePrompt', 'chatgptClaudeHandoffStatus']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.ok(html.indexOf('id="chatgptPrompt"') < html.indexOf('id="chatgptFinalClaudePrompt"'));
  assert.ok(html.indexOf('id="chatgptFinalClaudePrompt"') < html.indexOf('id="claudeResponse"'));
  assert.match(script, /PROMPT FINAL PARA CLAUDE/i);
  assert.match(script, /A arquitetura HTML e os arquivos globais continuam sob responsabilidade da plataforma/);
});

test('ChatGPT prompt request includes the topic and the selected active destination without private credentials', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const promptBuilder = await readFile(new URL('../src/chatgpt-editorial.js', import.meta.url), 'utf8');
  assert.match(script, /topic: \$\('topic'\)\.value/);
  assert.match(script, /targetBlog: selectedBlog\?\.name/);
  assert.match(script, /targetBlogUrl: selectedBlog\?\.url/);
  assert.match(promptBuilder, /TOPIC TO INVESTIGATE/);
  assert.match(promptBuilder, /DESTINATION BLOG/);
  assert.doesNotMatch(promptBuilder, /access_token|refresh_token|client_secret|MCP_TOKEN/i);
});


test('feed monitoring can be read and enabled for inactive blogs owned by the same user, never another tenant', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const getStart = routes.indexOf("router.get('/blogs/:blogId/feed-monitor'");
  const postStart = routes.indexOf("router.post('/blogs/:blogId/feed-monitor'");
  const end = routes.indexOf('/*\\n * ============================================================\\n * FEED COMPLETO', postStart);
  const getHandler = routes.slice(getStart, postStart);
  const postHandler = routes.slice(postStart, end);
  assert.match(getHandler, /SELECT id,name FROM blogs WHERE id=\$1 AND user_id=\$2/);
  assert.match(postHandler, /SELECT id FROM blogs WHERE id=\$1 AND user_id=\$2/);
  assert.match(postHandler, /runEnabledFeedChecks\(req\.user\.id, req\.params\.blogId\)/);
});

test('feed monitoring checks only the Blogger currently selected in the workspace', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  assert.match(script, /const selectedBlog = knownBlogs\.find/);
  assert.match(script, /readFeedMonitor\(selectedBlog\.id\)/);
  assert.match(script, /const targets = selectedBlog \? \[selectedBlog\] : \[\]/);
  assert.match(script, /blogId: \$\('blogSelect'\)\.value/);
  assert.match(html, /somente o Blogger atualmente carregado na área de trabalho/i);
  assert.doesNotMatch(script, /const targets = knownBlogs;/);
});
