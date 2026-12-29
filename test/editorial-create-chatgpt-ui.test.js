import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('editorial creation screen presents ChatGPT research before the Claude briefing', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const claude = html.indexOf('id="claudePrompt"');
  const chatgpt = html.indexOf('id="chatgptPrompt"');
  const researchResult = html.indexOf('id="chatgptResearchResult"');
  const refreshClaude = html.indexOf('id="refreshClaudeBriefWithChatGpt"');
  assert.ok(chatgpt >= 0 && claude > chatgpt, 'ChatGPT research must precede the Claude briefing');
  assert.ok(researchResult > chatgpt && refreshClaude > researchResult && refreshClaude < claude,
    'the ChatGPT answer box and Claude refresh action must follow the ChatGPT prompt');
  for (const id of ['researchDateMode', 'researchSpecificDate', 'researchDateStart', 'researchDateEnd', 'researchLanguage', 'researchCategory', 'researchContentType', 'researchMarket', 'generateChatGptPrompt']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /PROMPT FINAL PARA CLAUDE|ChatGPT/);
  assert.match(html, /value="specific">Uma data específica/);
  assert.match(html, /id="specificDateWrap"/);
  assert.match(html, /Data de referência para pesquisar artigos externos/);
  assert.match(html, /id="editorialMcpEndpoint"/);
  assert.match(html, /id="copyEditorialMcpEndpoint"/);
  assert.match(html, /id="editorialMcpStatus"/);
  assert.match(html, /Monitoramento automático do feed/);
  assert.match(script, /oauth-authorization-server/);
  assert.match(script, /oauth-protected-resource\/mcp/);
  assert.match(script, /authorization\.scopes_supported\?\.includes\('offline_access'\)/);
  assert.match(script, /discoveryReady/);
  assert.match(script, /campo de URL ao adicionar um servidor MCP personalizado/);
  assert.match(html, /a documentação não lista o plano Free/i);
  assert.doesNotMatch(script, /health\.configured === true/);
  assert.match(script, /researchDateMode/); assert.match(script, /selections\.specific_date/);
  assert.match(html, /Selecione o Blogger de destino/);
  assert.match(html, /<select id="researchCategory">/);
  assert.match(html, /chatgptResearchResult/);
  assert.match(html, /refreshClaudeBriefWithChatGpt/);
  assert.match(html, /value="Finance"/);
  assert.match(html, /value="Technology"/);
  assert.match(html, /value="Politics &amp; Government"/);
  assert.match(html, /value="Other News"/);
  assert.doesNotMatch(html, /Recomendação automática/);
  assert.match(html, /id="feedMonitorStatus"/);
  assert.match(html, /id="enableFeedMonitor"/);
  assert.ok(html.indexOf('id="htmlArchitectureSource"') < html.indexOf('id="claudePrompt"'));
  assert.match(html, /Salvar estrutura extraída/);
  assert.match(html, /identifica automaticamente a arquitetura, os estilos CSS, os scripts JavaScript/i);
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


test('article and page creation exposes the two intelligence modes and passes the choice to both assistants', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /name="intelligenceMode" value="advanced"/);
  assert.match(html, /name="intelligenceMode" value="standard" checked/);
  assert.match(html, /Inteligência superior/);
  assert.match(html, /Inteligência normal/);
  assert.match(script, /intelligenceMode: document\.querySelector\('input\[name="intelligenceMode"\]:checked'\)/);
  assert.match(script, /get_selected_blog_intelligence|intelligenceMode/);
  assert.match(script, /O modo de inteligência mudou/);
});

test('HTML model extraction is automatic and no manual CSS, JavaScript or design-token boxes remain', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(html, /id="htmlArchitectureSource"/);
  assert.match(html, /id="htmlArchitectureType" type="hidden"/);
  assert.doesNotMatch(html, /Onde reutilizar esta arquitetura|<select id="htmlArchitectureType"/);
  assert.match(html, /Extrair estrutura automaticamente/);
  assert.match(html, /Salvar estrutura extraída/);
  assert.match(html, /economizar tokens no ChatGPT e no Claude/i);
  for (const id of ['globalCss','globalJs','globalDesignTokens','saveGlobalAssets','globalAssetLibrary']) {
    assert.doesNotMatch(html, new RegExp(id));
  }
  assert.doesNotMatch(script, /\$\('globalCss'\)|\$\('globalJs'\)|\$\('globalDesignTokens'\)|loadGlobalAssetLibrary/);
  assert.match(script, /pendingExtractedAssets = data\.extractedAssets/);
  assert.match(script, /data\.globalAssets\?\.saved/);
  assert.match(routes, /extractEmbeddedEditorialAssets/);
  assert.match(routes, /INSERT INTO editorial_asset_library_versions/);
  assert.match(routes, /Arquivos externos não são baixados/);
});


test('private draft exposes a separate manual Blogger export for HTML, global CSS and global JS', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  for (const id of ['exportEditorialDraft', 'editorialExportPanel', 'exportHtml', 'exportCss', 'exportJs']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(script, /\/editorial\/drafts\/.*\/export/);
  assert.match(script, /data-copy-export/);
  assert.match(html, /CSS global e o JavaScript global continuam separados para instalação única no tema compartilhado/);
  assert.match(html, /Nada é publicado automaticamente/);
  assert.match(html, /id="customCssPosition"/);
  assert.match(html, /value="final" selected>Final do HTML/);
  assert.match(html, /value="below_hero"/);
  assert.match(script, /customCssPosition: \$\('customCssPosition'\)\.value/);
  assert.match(script, /draft_css_position/);
});

test('ChatGPT prompt flow checks and can enable automatic feed monitoring before research', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /refreshFeedMonitor/);
  assert.match(script, /'\/blogs\/'/);
  assert.match(script, /'\/feed-monitor'/);
  assert.match(script, /enabled: true/);
  assert.match(script, /Monitoramento automático ATIVADO/);
  assert.match(script, /Blogger selecionado/);
});


test('feed monitoring covers synchronized Blogger articles and pages on enable and single-blog sync', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(routes, /SELECT id,title,url,content_html,content_text,'article' AS document_type\s+FROM posts/);
  assert.match(routes, /SELECT id,title,url,content_html,content_text,'page' AS document_type\s+FROM pages/);
  assert.match(routes, /const analysisDocuments = documents\.rows\.map/);
  assert.match(routes, /document_type \+ ':' \+ String\(item\.id\)/);
  assert.match(routes, /const findings = analyzePosts\(analysisDocuments\)/);
  assert.match(routes, /await runEnabledFeedChecks\(userId, selectedBlog\.id\)/);
  assert.match(routes, /refreshBloggerCatalog\(req\.user\.id, owned\.rows\[0\]\.blogger_blog_id\)/);
  assert.match(routes, /refreshBloggerCatalog\(req\.user\.id\)/);
});

test('Claude package gate treats a latest disabled monitoring event as not enabled', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /CASE WHEN setting\.event_type='feed_monitoring_enabled' THEN setting\.created_at ELSE NULL END AS enabled_at/);
  assert.match(handler, /event_type IN \('feed_monitoring_enabled','feed_monitoring_disabled'\)/);
});

test('Claude package endpoint enforces completed feed monitoring only for selected Blogger', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/claude-package'");
  const end = routes.indexOf("router.post('/editorial/validate-claude-response'", start);
  const handler = routes.slice(start, end);
  assert.match(handler, /editorial_feed_monitoring_not_ready/);
  assert.match(handler, /monitoringReady/);
  assert.match(handler, /expected_blogs: 1/);
    assert.match(handler, /b\.id=\$2/);
  assert.match(handler, /p\.blog_id=\$2/);
  assert.match(handler, /pg\.blog_id=\$2/);
  assert.match(handler, /feed_monitoring_enabled/);
  assert.match(handler, /feed_monitoring_disabled/);
  assert.match(handler, /feed_monitoring_check/);
  assert.match(handler, /checked_at/);
  assert.match(handler, /totalDocuments/);
  assert.ok(handler.indexOf('editorial_feed_monitoring_not_ready') < handler.indexOf('const corpusResult'));
});

test('architecture analysis summarizes detected features without retaining template code or URLs', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /\['has_hero_image', 'imagem principal'\]/);
  assert.match(script, /\['has_image_preload', 'preload da imagem principal'\]/);
  assert.match(script, /\['has_carousel', 'carrossel'\]/);
  assert.match(script, /\['has_quiz', 'quiz'\]/);
  assert.match(script, /\['has_interactive_scripts', 'scripts interativos'\]/);
  assert.match(script, /\['has_responsive_rules', 'regras responsivas'\]/);
  assert.match(script, /O texto editorial e o HTML original não são armazenados/);
});
test('ChatGPT prompt generation and copying are blocked until feed monitoring is active', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /let knownBlogs = \[\]/);
  assert.match(script, /feedMonitorReady = false/);
  assert.match(script, /item\.state\.lastCheck\?\.created_at/);
  assert.match(script, /checkedAt < changedAt/);
  assert.match(script, /knownBlogs/);
  assert.match(script, /recomendação automática exige todos os blogs ativos/i);
  assert.match(script, /if \(!await refreshFeedMonitor\(\)\) throw new Error/);
  assert.match(script, /Cópia bloqueada: ative e conclua o monitoramento do Blogger selecionado/);
  assert.match(script, /\$\('generateChatGptPrompt'\)\.disabled = !feedMonitorReady/);
});


test('ChatGPT research prompt resolves Blogger identity from the authenticated account', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const start = routes.indexOf("router.post('/editorial/chatgpt-prompt'");
  const end = routes.indexOf("// Editorial handoff:", start);
  const handler = routes.slice(start, end);
  assert.ok(handler.includes('SELECT id,name,url FROM blogs WHERE user_id=$1 AND id=$2'));
  assert.ok(handler.includes('if (!selectedBlog.rowCount)'));
  assert.ok(handler.includes('blogName: blog.name'));
  assert.ok(handler.includes('blogUrl: blog.url'));
  assert.ok(!handler.includes('blogName: req.body'));
});


test('changing the selected Blogger clears prompts, research context and preview state', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const start = script.indexOf('function invalidateEditorialSelectionState');
  const end = script.indexOf("$('enableFeedMonitor').addEventListener", start);
  const invalidation = script.slice(start, end);
  for (const expression of [
    /\$\('chatgptPrompt'\)\.value = ''/,
    /\$\('chatgptResearchResult'\)\.value = ''/,
    /\$\('claudePrompt'\)\.value = ''/,
    /\$\('claudeResponse'\)\.value = ''/,
    /\$\('briefPanel'\)\.hidden = true/,
    /validatedContent = null/,
    /currentDraftId = null/,
    /\$\('previewPanel'\)\.hidden = true/
  ]) assert.match(invalidation, expression);
  assert.match(invalidation, /prevent cross-blog reuse|Blogger alterado/);
  assert.match(invalidation, /\$\('blogSelect'\)\.addEventListener\('change'/);
  assert.match(invalidation, /refreshFeedMonitor\(\)/);
});

test('changing topic, content type or research filters invalidates stale ChatGPT results', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /for \(const id of \['topic','contentType','researchDateMode','researchSpecificDate','researchDateStart','researchDateEnd','researchLanguage','researchCategory','researchContentType','researchMarket','researchExtra'\]\)/);
  assert.match(script, /invalidateEditorialSelectionState\('As opções de pesquisa foram alteradas\.'\)/);
});

test('sends the pasted ChatGPT result into the Claude package refresh action', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /const researchContext = \$\('chatgptResearchResult'\)\?\.value \|\| ''/);
  assert.match(script, /sources, researchContext/);
  assert.match(script, /refreshClaudeBriefWithChatGpt/);
  assert.match(script, /topic: \$\('topic'\)\.value\.trim\(\)/);
});


test('offers one action to copy both generated prompts in clearly separated blocks', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /id="copyBothPrompts"[^>]*disabled/);
  assert.ok(html.includes('Copiar os dois prompts (Claude + ChatGPT)'));
  assert.match(script, /function updateCombinedPromptCopyState/);
  assert.match(script, /PROMPT 1 — CLAUDE/);
  assert.match(script, /PROMPT 2 — CHATGPT/);
  assert.ok(script.includes('navigator.clipboard.writeText(combined)'));
  assert.ok(script.includes('updateCombinedPromptCopyState()'));
});


test('ChatGPT research prompts and pasted results are persisted in private per-Blogger sessions', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const migration = await readFile(new URL('../db/migrations/023_editorial_research_sessions.sql', import.meta.url), 'utf8');
  assert.match(html, /id="openChatGptResearch"/);
  assert.match(html, /id="researchSessionHistory"/);
  assert.match(script, /\/editorial\/research-sessions/);
  assert.match(script, /currentResearchSessionId/);
  assert.match(script, /loadResearchSessionHistory/);
  assert.match(script, /chatgptResult: researchContext/);
  assert.match(script, /claudePrompt: pkg\.prompt_for_claude/);
  assert.match(routes, /WHERE user_id=\$1 AND blog_id=\$2/);
  assert.match(routes, /blog_id=\(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$1 LIMIT 1\)/);
  assert.match(routes, /WHERE id=\$4 AND user_id=\$5 AND blog_id=\$6/);
  assert.match(routes, /RETURNING id::text,status,updated_at/);
  assert.match(routes, /editorial_blog_not_active/);
  assert.match(migration, /REFERENCES app_users\(id\)/);
  assert.match(migration, /REFERENCES blogs\(id\)/);
  assert.match(migration, /chatgpt_prompt TEXT NOT NULL/);
  assert.match(migration, /chatgpt_result TEXT NOT NULL/);
  assert.match(migration, /claude_prompt TEXT NOT NULL/);
});


test('research session updates require the same selected Blogger and stale Claude briefs cannot be copied', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.ok(routes.includes('WHERE id=$4 AND user_id=$5 AND blog_id=$6'));
  assert.ok(routes.includes('AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$5 LIMIT 1)'));
  assert.ok(script.includes("blogId: $('blogSelect').value"));
  assert.ok(script.includes('researchIsInClaudeBrief'));
  assert.ok(script.includes("research === claudeBriefResearchSnapshot"));
  assert.ok(script.includes("$('chatgptResearchResult').addEventListener('input', updateCombinedPromptCopyState)"));
});


test('saved research can be reopened only under the selected Blogger', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  assert.match(html, /id="researchSessionHistory"/);
  assert.ok(script.includes('Reabrir esta pesquisa'));
  assert.ok(script.includes('restoreResearchSession'));
  assert.ok(script.includes('session.chatgpt_prompt'));
  assert.ok(script.includes('session.chatgpt_result'));
  assert.ok(script.includes('session.claude_prompt'));
  assert.ok(script.includes("String(session.blog_id) !== String(blogId)"));
  assert.ok(routes.includes('WHERE id=$1 AND user_id=$2 AND blog_id=$3'));
  assert.ok(routes.includes('AND blog_id=(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=$2 LIMIT 1)'));
  assert.ok(routes.includes('chatgpt_prompt,chatgpt_result,claude_prompt'));
});


test('preview applies the selected per-draft CSS position without executing JavaScript', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const assets = await readFile(new URL('../src/editorial-asset-library.js', import.meta.url), 'utf8');
  assert.match(script, /customCss: \$\('customCss'\)\.value/);
  assert.match(script, /customCssPosition: \$\('customCssPosition'\)\.value/);
  assert.match(routes, /applyEditorialDraftCss\(preview\.renderedHtml, customCss, customCssPosition\)/);
  assert.match(routes, /renderedHtml: positionedPreview\.html/);
  assert.match(routes, /editorial_css_below_hero_requires_hero/);
  assert.match(assets, /data-editorial-draft-css/);
  assert.match(script, /preview\.globalCss/);
  assert.doesNotMatch(script, /preview\.globalJs/);
});


test('HTML model import extracts embedded CSS and JavaScript without exposing manual code fields', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /identifica automaticamente a arquitetura, os estilos CSS, os scripts JavaScript/i);
  assert.match(js, /pendingExtractedAssets = data\.extractedAssets/);
  assert.match(js, /data\.globalAssets\?\.saved/);
  assert.doesNotMatch(html, /id="globalCss"|id="globalJs"|id="globalDesignTokens"/);
  assert.doesNotMatch(js, /\$\('globalCss'\)|\$\('globalJs'\)|\$\('globalDesignTokens'\)|loadGlobalAssetLibrary/);
});


test('articles and pages use the shared Blogger shell orange plus instead of duplicate page buttons', async () => {
  const articles = await readFile(new URL('../public/articles.html', import.meta.url), 'utf8');
  const pages = await readFile(new URL('../public/pages.html', import.meta.url), 'utf8');
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  const shellCss = await readFile(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  const createScript = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(shell, /class="bc-fab"/);
  assert.match(shellCss, /background:var\(--bc-orange\)/);
  assert.match(shell, /path === '\/articles\.html' \? 'article' : 'page'/);
  assert.match(shell, /searchParams\.set\('type',createType\)/);
  assert.doesNotMatch(shell, /bc-fab-menu|Nova postagem|Nova página/);
  assert.doesNotMatch(articles, /quickCreateToggle|quick-create-fab/);
  assert.doesNotMatch(pages, /quickCreateToggle|quick-create-fab/);
  assert.doesNotMatch(articles, /Criar conteúdo com Claude/);
  assert.match(createScript, /new URLSearchParams\(window\.location\.search\)\.get\('type'\)/);
});


test('shared Blogger floating plus opens article/page creation from the editorial workspace', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const shell = await readFile(new URL('../public/blogger-shell.js', import.meta.url), 'utf8');
  const shellCss = await readFile(new URL('../public/blogger-shell.css', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(html, /blogger-shell\.css/);
  assert.match(html, /blogger-shell\.js/);
  assert.match(shell, /const createType = path === '\/articles\.html' \? 'article' : 'page'/);
  assert.match(shell, /searchParams\.set\('type',createType\)/);
  assert.doesNotMatch(shell, /bc-fab-menu|aria-controls="bcCreateMenu"/);
  assert.match(shellCss, /\.bc-fab-wrap\{position:fixed;left:auto;right:24px;bottom:24px/);
  assert.match(script, /new URLSearchParams\(window\.location\.search\)\.get\('type'\)/);
  assert.ok(html.indexOf('id="chatgptPromptPanel"') < html.indexOf('id="briefPanel"'));
});

test('MCP endpoint is shown above the ChatGPT prompt when OAuth discovery is valid, while activation stays in settings', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const settings = await readFile(new URL('../public/settings.html', import.meta.url), 'utf8');
  const settingsScript = await readFile(new URL('../public/settings.js', import.meta.url), 'utf8');
  const link = html.indexOf('id="editorialMcpLink"');
  const prompt = html.indexOf('id="chatgptPrompt"');
  const researchHeading = html.indexOf('Preparar pesquisa externa para o ChatGPT');
  const dateSelector = html.indexOf('id="researchDateMode"');
  assert.ok(link > researchHeading && link < dateSelector, 'MCP link must appear directly below the external research heading');
  assert.ok(link < prompt, 'MCP link must remain inside the editorial creation screen before the ChatGPT prompt');
  assert.match(html, /id="editorialMcpEndpoint" href="https:\/\/blogger-cannibalization-ai\.onrender\.com\/mcp"/);
  assert.match(script, /fetch\('\/\.well-known\/oauth-authorization-server'/);
  assert.match(script, /fetch\('\/\.well-known\/oauth-protected-resource\/mcp'/);
  assert.match(script, /discoveryReady/);
  assert.doesNotMatch(script, /fetch\('\/mcp\/health'/);
  assert.match(script, /copyEditorialMcpEndpoint/);
  assert.match(settings, /id="mcpExternalEnabled"/);
  assert.match(settings, /id="saveMcpExternalEnabled"/);
  assert.doesNotMatch(settings, /id="mcpEndpoint"|id="copyMcpEndpoint"|Endereço MCP/);
  assert.doesNotMatch(settingsScript, /copyMcpEndpoint|mcpEndpoint/);
});


test('research setup provides inclusive date ranges and a broad news category list', async () => {
  const html = await readFile(new URL('../public/editorial-create.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const builder = await readFile(new URL('../src/chatgpt-editorial.js', import.meta.url), 'utf8');
  assert.match(html, /value="specific">Uma data específica/);
  assert.match(html, /id="researchSpecificDate" type="date"/);
  assert.match(html, /value="range">Período — data inicial até data final/);
  assert.match(html, /id="researchDateStart" type="date"/);
  assert.match(html, /id="researchDateEnd" type="date"/);
  assert.match(html, /<select id="researchCategory">/);
  for (const category of ['Politics &amp; Government','Technology','Health &amp; Medicine','Sports','Other News']) assert.ok(html.includes(category));
  assert.match(script, /date: \$\('researchSpecificDate'\)\.value/);
  assert.match(script, /dateStart: \$\('researchDateStart'\)\.value/);
  assert.match(script, /dateEnd: \$\('researchDateEnd'\)\.value/);
  assert.match(routes, /date: req\.body\?\.date/);
  assert.match(routes, /dateStart: req\.body\?\.dateStart/);
  assert.match(routes, /dateEnd: req\.body\?\.dateEnd/);
  assert.match(builder, /date_range_required/);
  assert.match(builder, /inclusive/);
});


test('restores saved date range and research selections from backend metadata', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(script, /selections\.date_mode/);
  assert.match(script, /selections\.date_start/);
  assert.match(script, /selections\.date_end/);
  assert.match(script, /researchDateMode/); assert.match(script, /selections\.specific_date/);
  assert.match(script, /selections\.content_type/);
  assert.match(script, /selections\.extra_instructions/);
});


test('specific external research date is saved and restored with the private research session', async () => {
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  const builder = await readFile(new URL('../src/chatgpt-editorial.js', import.meta.url), 'utf8');
  assert.match(script, /'researchSpecificDate'/);
  assert.match(script, /date: \$\('researchSpecificDate'\)\.value/);
  assert.match(script, /\$\('researchSpecificDate'\)\.value = selections\.date/);
  assert.match(builder, /dateInstruction/);
  assert.match(builder, /Use only stories published on or clearly updated on/);
});

test('draft lists, versions, detail, export and architecture remain scoped to the active Blogger', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/editorial-create.js', import.meta.url), 'utf8');
  assert.match(routes, /editorial_blog_not_active/);
  assert.match(routes, /WHERE user_id=\$1 AND blog_id=\$3 AND is_active=TRUE/);
  assert.match(routes, /WHERE user_id=\$1 AND id=\$2 AND blog_id=\$3 AND content_type IN/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND content_type IN/);
  assert.match(routes, /WHERE user_id=\$1 AND id=\$2 AND blog_id=\$3/);
  assert.match(routes, /WHERE user_id=\$1 AND blog_id=\$2 AND is_active=TRUE LIMIT 1/);
  assert.match(routes, /a\.blog_id=d\.blog_id/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3/);
  assert.match(routes, /d\.blog_id=\(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$1 LIMIT 1\)/);
  assert.match(routes, /d\.blog_id=\(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$2 LIMIT 1\)/);
  assert.match(routes, /WHERE d\.id=\$1 AND d\.user_id=\$2\s+AND d\.blog_id=\(SELECT blog_id FROM editorial_selected_blogs WHERE user_id=\$2 LIMIT 1\)/);
  assert.match(script, /await loadEditorialDrafts\(\)/);
  assert.match(script, /await loadHtmlArchitecture\(\)/);
  assert.match(script, /await loadResearchSessionHistory\(\)/);
  assert.match(script, /await refreshEditorialMediaReadiness\(\)/);
});


test('research and Claude handoff endpoints require the active Blogger and load only one blog', async () => {
  const routes = await readFile(new URL('../src/routes.js', import.meta.url), 'utf8');
  const researchStart = routes.indexOf("router.post('/editorial/research-sessions'");
  const researchEnd = routes.indexOf("router.patch('/editorial/research-sessions/:id'", researchStart);
  const researchPost = routes.slice(researchStart, researchEnd);
  const chatStart = routes.indexOf("router.post('/editorial/chatgpt-prompt'");
  const claudeStart = routes.indexOf("router.post('/editorial/claude-package'", chatStart);
  const claudeEnd = routes.indexOf("router.post('/editorial/validate-claude-response'", claudeStart);
  const chatPrompt = routes.slice(chatStart, claudeStart);
  const claudePackage = routes.slice(claudeStart, claudeEnd);
  assert.match(researchPost, /editorial_blog_not_active/);
  assert.match(chatPrompt, /editorial_blog_not_active/);
  assert.match(claudePackage, /editorial_blog_not_active/);
  assert.match(claudePackage, /WHERE user_id=\$1 AND id=\$2/);
  assert.match(claudePackage, /const blogs = \[targetBlog\]/);
  assert.doesNotMatch(claudePackage, /WHERE user_id=\$1 ORDER BY name/);
});
