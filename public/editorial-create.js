(() => {
  const $ = id => document.getElementById(id);
  let validatedContent = null;
  let currentDraftId = null;
  let previewAssetLibraryVersionId = null;
  let previewHtmlArchitectureVersionId = null;
  let preserveLegacyAssets = false;
  let activeArchitectureSummary = null;
  let knownBlogs = [];
  let feedMonitorReady = false;
  const csrf = () => {
    const match = document.cookie.match(/(?:^|; )csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
  };
  async function api(path, body, method = 'POST') {
    const response = await fetch('/api' + path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf() },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível concluir a operação.');
    return data;
  }
  async function readFeedMonitor(blogId) {
    const response = await fetch('/api/blogs/' + encodeURIComponent(blogId) + '/feed-monitor', {
      credentials: 'same-origin', cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível verificar o monitoramento.');
    return data;
  }
  async function refreshFeedMonitor() {
    const selectedBlogId = $('blogSelect').value;
    const status = $('feedMonitorStatus');
    const button = $('enableFeedMonitor');
    const generateButton = $('generateChatGptPrompt');
    feedMonitorReady = false;
    button.disabled = true;
    generateButton.disabled = true;
    if (!knownBlogs.length) {
      status.textContent = 'Nenhum Blogger conectado. Conecte sua conta Google para continuar.';
      return false;
    }
    if (!selectedBlogId) {
      status.textContent = 'Escolha o Blogger ativo que receberá a criação. O monitoramento editorial verificará todos os blogs conectados.';
      button.textContent = 'Escolha o Blogger ativo';
      return false;
    }
    status.textContent = 'Verificando o monitoramento de todos os blogs conectados…';
    try {
      const targets = knownBlogs;
      if (!targets.length) throw new Error('O blog selecionado não foi encontrado.');
      const states = await Promise.all(targets.map(async blog => ({
        blog, state: await readFeedMonitor(blog.id)
      })));
      const disabled = states.filter(item => {
        const changedAt = Date.parse(item.state.lastChangedAt || '');
        const checkedAt = Date.parse(item.state.lastCheck?.created_at || '');
        return !item.state.enabled || !Number.isFinite(changedAt) ||
          !Number.isFinite(checkedAt) || checkedAt < changedAt;
      });
      feedMonitorReady = disabled.length === 0;
      if (feedMonitorReady) {
        status.textContent = 'Monitoramento automático ATIVADO em todos os blogs conectados. A análise editorial compara artigos e páginas da sua conta inteira.';
        button.textContent = 'Monitoramento já está ativado';
        button.disabled = true;
        generateButton.disabled = false;
      } else {
        status.textContent = disabled.length + ' de ' + targets.length + ' blogs conectados estão sem monitoramento ou sem verificação inicial concluída. Ative e conclua a análise de todos antes de preparar ou copiar o prompt.';
        button.textContent = 'Ativar monitoramento de todos os blogs';
        button.disabled = false;
      }
      return feedMonitorReady;
    } catch (error) {
      status.textContent = error.message + ' A preparação do prompt permanece bloqueada.';
      return false;
    }
  }
  $('blogSelect').addEventListener('change', async () => {
    const blogId = $('blogSelect').value;
    if (!blogId) {
      await refreshFeedMonitor();
      return;
    }
    $('feedMonitorStatus').textContent = 'Salvando Blogger ativo…';
    try {
      await api('/blogs/active', { blogId }, 'PUT');
      $('feedMonitorStatus').textContent = 'Blogger salvo. Sincronizando somente este Blogger…';
      const syncResult = await api('/blogs/active/sync', {});
      const sync = syncResult.sync || {};
      if (sync.error) throw new Error(sync.error);
      await refreshFeedMonitor();
    } catch (error) {
      $('feedMonitorStatus').textContent = error.message + ' A seleção anterior foi preservada.';
      await loadBlogs();
    }
  });
  $('enableFeedMonitor').addEventListener('click', async () => {
    const selectedBlogId = $('blogSelect').value;
    const targets = knownBlogs;
    const button = $('enableFeedMonitor');
    const status = $('feedMonitorStatus');
    if (!targets.length) return;
    button.disabled = true;
    status.textContent = 'Ativando o monitoramento de todos os blogs e executando as verificações iniciais…';
    try {
      for (const blog of targets) {
        await api('/blogs/' + encodeURIComponent(blog.id) + '/feed-monitor', { enabled: true });
      }
      await refreshFeedMonitor();
    } catch (error) {
      status.textContent = error.message + ' Verifique o estado antes de continuar.';
      button.disabled = false;
    }
  });
  async function loadBlogs() {
    try {
      const response = await fetch('/api/blogs', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      const select = $('blogSelect');
      knownBlogs = Array.isArray(data.blogs) ? data.blogs : [];
      for (const blog of knownBlogs) {
        const option = document.createElement('option');
        option.value = blog.id;
        option.textContent = blog.name || blog.url || 'Blog ' + blog.id;
        select.appendChild(option);
      }
      select.value = data.activeBlogId ? String(data.activeBlogId) : '';
    } catch { $('packageStatus').textContent = 'Não foi possível carregar os blogs. Atualize a página e tente novamente.'; }
    await refreshFeedMonitor();
  }
  function safeCatalogUrl(value) {
    try {
      const url = new URL(String(value || ''), window.location.origin);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }
  function appendText(parent, tag, value, className = '') {
    const node = document.createElement(tag);
    node.textContent = String(value ?? '');
    if (className) node.className = className;
    parent.appendChild(node);
    return node;
  }
  function renderEditorialReview(pkg) {
    const root = $('catalogReview');
    root.replaceChildren();
    const documents = Array.isArray(pkg.related_documents) ? pkg.related_documents : [];
    const findings = Array.isArray(pkg.cannibalization_findings) ? pkg.cannibalization_findings : [];
    const relatedDetails = document.createElement('details');
    relatedDetails.className = 'catalog-review-group';
    const relatedSummary = document.createElement('summary');
    relatedSummary.textContent = 'Revisar conteúdos relacionados (' + documents.length + ')';
    relatedDetails.appendChild(relatedSummary);
    if (!documents.length) appendText(relatedDetails, 'p', 'Nenhum conteúdo relacionado foi encontrado no catálogo.');
    const documentList = document.createElement('div');
    documentList.className = 'catalog-review-list';
    for (const entry of documents) {
      const card = window.document.createElement('article');
      card.className = 'catalog-review-item';
      const title = window.document.createElement('h3');
      const href = safeCatalogUrl(entry.url);
      if (href) {
        const link = window.document.createElement('a');
        link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = entry.title || 'Conteúdo sem título';
        title.appendChild(link);
      } else title.textContent = entry.title || 'Conteúdo sem título';
      card.appendChild(title);
      appendText(card, 'p', [entry.blog_name, entry.document_type === 'page' ? 'Página' : 'Artigo',
        'Relevância no catálogo: ' + Number(entry.similarity_score || 0).toFixed(2)].filter(Boolean).join(' · '), 'catalog-review-meta');
      if (Array.isArray(entry.matched_terms) && entry.matched_terms.length)
        appendText(card, 'p', 'Termos coincidentes: ' + entry.matched_terms.join(', '), 'catalog-review-meta');
      if (entry.excerpt) appendText(card, 'p', entry.excerpt, 'catalog-review-excerpt');
      documentList.appendChild(card);
    }
    relatedDetails.appendChild(documentList);
    root.appendChild(relatedDetails);

    const conflictDetails = document.createElement('details');
    conflictDetails.className = 'catalog-review-group conflict-review';
    const conflictSummary = document.createElement('summary');
    conflictSummary.textContent = 'Examinar alertas de possível canibalização (' + findings.length + ')';
    conflictDetails.appendChild(conflictSummary);
    if (!findings.length) appendText(conflictDetails, 'p', 'Nenhum par foi classificado como possível conflito pelo comparador textual.');
    const conflictList = document.createElement('div');
    conflictList.className = 'catalog-review-list';
    const riskLabel = risk => risk === 'HIGH' ? 'Risco alto — investigar primeiro' : risk === 'MEDIUM' ? 'Risco médio — sobreposição possível' : 'Sem classificação de risco';
    const typeLabel = type => type === 'canibalizacao_provavel' ? 'Possível canibalização' : type === 'possivel_conflito' ? 'Possível conflito temático' : 'Alerta';
    for (const finding of findings) {
      const card = document.createElement('article');
      card.className = 'catalog-review-item conflict-item';
      appendText(card, 'p', riskLabel(finding.risk) + ' · ' + typeLabel(finding.classification), 'catalog-review-risk');
      appendText(card, 'p', 'Pontuação de similaridade textual: ' + Number(finding.score || 0).toFixed(3) +
        ' · ' + (finding.intent_difference ? 'Os títulos indicam modificadores de intenção diferentes.' : 'O comparador não detectou modificadores de intenção diferentes.'),
        'catalog-review-meta');
      for (const post of (finding.posts || [])) {
        const row = document.createElement('p');
        row.className = 'conflict-document';
        const href = safeCatalogUrl(post.url);
        if (href) {
          const link = document.createElement('a');
          link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
          link.textContent = post.title || 'Conteúdo sem título';
          row.appendChild(link);
        } else row.textContent = post.title || 'Conteúdo sem título';
        row.appendChild(document.createTextNode(post.blog_name ? ' — ' + post.blog_name : ''));
        card.appendChild(row);
      }
      if (Array.isArray(finding.shared_terms) && finding.shared_terms.length)
        appendText(card, 'p', 'Termos compartilhados: ' + finding.shared_terms.join(', '), 'catalog-review-meta');
      if (Array.isArray(finding.topics) && finding.topics.length)
        appendText(card, 'p', 'Tópicos compartilhados: ' + finding.topics.join(', '), 'catalog-review-meta');
      appendText(card, 'p', finding.recommendation || 'Compare a intenção de busca e os dados do Search Console antes de qualquer alteração.', 'catalog-review-recommendation');
      conflictList.appendChild(card);
    }
    conflictDetails.appendChild(conflictList);
    root.appendChild(conflictDetails);
    appendText(root, 'p', 'Importante: relevância e similaridade textual não são visualizações, volume de busca nem prova definitiva de canibalização. Nenhum conteúdo existente será alterado.', 'catalog-review-note');
  }


  $('researchDateMode').addEventListener('change', () => {
    $('specificDateWrap').hidden = $('researchDateMode').value !== 'specific';
  });
  $('generateChatGptPrompt').addEventListener('click', async () => {
    const status = $('chatgptPromptStatus');
    $('generateChatGptPrompt').disabled = true;
    status.textContent = 'Confirmando o monitoramento antes de preparar o prompt…';
    try {
      if (!await refreshFeedMonitor()) throw new Error('Ative o monitoramento do feed em todos os blogs conectados antes de usar a recomendação automática.');
      status.textContent = 'Preparando o prompt com suas escolhas…';
      const selectedBlog = knownBlogs.find(blog => String(blog.id) === String($('blogSelect').value));
      const accessMode = $('catalogAccessMode').value;
      let catalogContext = null;
      if (accessMode === 'manual') {
        if (!$('topic').value.trim()) throw new Error('Informe o assunto para preparar o pacote manual do catálogo.');
        status.textContent = 'Atualizando e analisando o catálogo de todos os blogs para montar o pacote manual…';
        const contextData = await api('/editorial/claude-package', {
          topic: $('topic').value,
          contentType: $('contentType').value,
          blogId: $('blogSelect').value || undefined,
          sources: []
        });
        const pkg = contextData.package || {};
        catalogContext = {
          snapshot_at: new Date().toISOString(),
          total_blogs: contextData.catalog?.blogs || 0,
          total_documents: contextData.catalog?.documents || 0,
          blogs: pkg.blog_coverage || [],
          relevant_documents: pkg.related_documents || [],
          cannibalization_findings: pkg.cannibalization_findings || [],
          occupied_topics: pkg.occupied_topics || []
        };
      }
      const data = await api('/editorial/chatgpt-prompt', {
        accessMode,
        catalogContext,
        topic: $('topic').value,
        targetBlog: selectedBlog?.name || '',
        targetBlogUrl: selectedBlog?.url || '',
        outputType: $('contentType').value,
        dateMode: $('researchDateMode').value,
        date: $('researchDate').value,
        language: $('researchLanguage').value,
        category: $('researchCategory').value,
        researchContentType: $('researchContentType').value,
        market: $('researchMarket').value,
        extraInstructions: $('researchExtra').value
      });
      $('chatgptPrompt').value = data.prompt_for_chatgpt;
      status.textContent = accessMode === 'manual'
        ? 'Prompt pronto com o pacote atualizado do catálogo da sua conta. Copie e envie ao ChatGPT; ele deve analisar o snapshot antes de pesquisar fontes externas e informar a data da captura.'
        : 'Prompt pronto. Copie e envie ao ChatGPT conectado ao seu MCP individual; ele deverá consultar todos os blogs da sua conta antes de pesquisar notícias externas.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      $('generateChatGptPrompt').disabled = !feedMonitorReady;
    }
  });
  $('copyChatGptPrompt').addEventListener('click', async () => {
    const status = $('chatgptPromptStatus');
    if (!$('chatgptPrompt').value.trim()) {
      status.textContent = 'Prepare o prompt antes de copiar.';
      return;
    }
    if (!await refreshFeedMonitor()) {
      status.textContent = 'Cópia bloqueada: ative o monitoramento em todos os blogs conectados para usar a recomendação automática.';
      return;
    }
    try {
      await navigator.clipboard.writeText($('chatgptPrompt').value);
      status.textContent = 'Prompt copiado. Antes de pesquisar, confirme que o Monitoramento automático do feed está ativado. Cole no ChatGPT; depois da escolha da notícia, copie o bloco PROMPT FINAL PARA CLAUDE.';
    } catch {
      $('chatgptPrompt').focus();
      $('chatgptPrompt').select();
      status.textContent = 'Selecione o prompt e use Copiar no menu do tablet.';
    }
  });

  $('copyChatgptFinalClaudePrompt').addEventListener('click', async () => {
    const value = $('chatgptFinalClaudePrompt').value.trim();
    const status = $('chatgptClaudeHandoffStatus');
    if (!value) {
      status.textContent = 'Cole primeiro o bloco PROMPT FINAL PARA CLAUDE recebido do ChatGPT.';
      return;
    }
    if (!/PROMPT FINAL PARA CLAUDE/i.test(value)) {
      status.textContent = 'Confira o conteúdo: não encontrei o título PROMPT FINAL PARA CLAUDE. Cole o bloco completo gerado pelo ChatGPT.';
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = 'Prompt copiado. Agora abra o Claude e cole-o manualmente. A arquitetura HTML e os arquivos globais continuam sob responsabilidade da plataforma.';
    } catch {
      $('chatgptFinalClaudePrompt').focus();
      $('chatgptFinalClaudePrompt').select();
      status.textContent = 'Selecione o texto e use Copiar no menu do tablet.';
    }
  });

  $('generate').addEventListener('click', async () => {
    currentDraftId = null;
    previewAssetLibraryVersionId = null;
    preserveLegacyAssets = false;
    $('customCss').value = '';
    $('customJs').value = '';
    const topic = $('topic').value.trim();
    if (!topic) { $('packageStatus').textContent = 'Informe o assunto antes de continuar.'; return; }
    let sources = [];
    try {
      const rawSources = $('researchSources').value.trim();
      sources = rawSources ? JSON.parse(rawSources) : [];
      if (!Array.isArray(sources)) throw new Error('O campo de fontes precisa conter uma lista JSON.');
    } catch (error) {
      $('packageStatus').textContent = 'Fontes em formato inválido: ' + error.message;
      return;
    }
    $('generate').disabled = true;
    $('packageStatus').textContent = 'Consultando artigos e páginas do catálogo…';
    $('briefPanel').hidden = true;
    try {
      const data = await api('/editorial/claude-package', {
        topic, contentType: $('contentType').value,
        blogId: $('blogSelect').value || undefined,
        sources
      });
      const pkg = data.package;
      $('claudePrompt').value = pkg.prompt_for_claude;
      $('catalogSummary').textContent = data.catalog.documents + ' conteúdos analisados em ' + data.catalog.blogs + ' blogs conectados. Fontes externas incluídas: ' + pkg.external_sources.length + '. Blogs que precisam de sincronização: ' + data.catalog.blogs_needing_sync + '.';
      $('briefSummary').replaceChildren();
      const recommendation = document.createElement('p');
      recommendation.textContent = 'Blog recomendado: ' + (pkg.recommended_blog?.name || 'selecione após revisar o briefing');
      const related = document.createElement('p');
      related.textContent = 'Conteúdos relacionados encontrados: ' + pkg.related_documents.length;
      const conflicts = document.createElement('p');
      conflicts.textContent = 'Alertas de canibalização: ' + pkg.cannibalization_findings.length;
      const sync = document.createElement('p');
      sync.textContent = 'Sincronização: ' + data.catalog.sync.map(blog => blog.name + ' — ' + (blog.fresh ? 'atualizado' : 'precisa sincronizar')).join(' | ');
      const sourceSummary = document.createElement('p');
      sourceSummary.textContent = 'Fontes externas: ' + (pkg.external_sources.length ? pkg.external_sources.map(source => source.publisher + ': ' + source.title).join(' | ') : 'nenhuma fonte fornecida; a redação deverá sinalizar fatos que exigem pesquisa');
      $('briefSummary').append(recommendation, related, conflicts, sync, sourceSummary);
      renderEditorialReview(pkg);
      $('briefPanel').hidden = false;
      $('packageStatus').textContent = data.editorial_warning;
    } catch (error) {
      $('packageStatus').textContent = error.message;
    } finally { $('generate').disabled = false; }
  });
  $('copyPrompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('claudePrompt').value);
      $('packageStatus').textContent = 'Briefing copiado. Cole somente esse texto na conversa com Claude.';
    } catch {
      $('claudePrompt').focus(); $('claudePrompt').select();
      $('packageStatus').textContent = 'Selecione o texto e use Copiar no menu do tablet.';
    }
  });
  $('validateResponse').addEventListener('click', async () => {
    $('validationStatus').textContent = 'Validando…';
    $('validationPreview').hidden = true;
    try {
      const data = await api('/editorial/validate-claude-response', { response: $('claudeResponse').value, draftId: currentDraftId });
      validatedContent = data.content;
      $('validationStatus').textContent = 'Estrutura válida. Confira a prévia mobile e desktop. Nada foi salvo ou enviado ao Blogger.';
      $('validationPreview').textContent = JSON.stringify(data.content, null, 2);
      $('validationPreview').hidden = false;
      const preview = data.preview;
      previewAssetLibraryVersionId = preview.assetLibraryVersionId || null;
      previewHtmlArchitectureVersionId = preview.htmlArchitectureVersionId || null;
      if (preview.htmlArchitectureVersionNo) $('validationStatus').textContent += ' Arquitetura HTML v' + preview.htmlArchitectureVersionNo + ' aplicada à prévia.';
      if (preview.assetLibraryVersionNo) $('validationStatus').textContent += ' Biblioteca global v' + preview.assetLibraryVersionNo + ' aplicada à prévia.';
      else $('validationStatus').textContent += ' Sem CSS global vinculado a esta prévia.';
      const previewCss = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src https:; font-src \'none\'; connect-src \'none\'; form-action \'none\'; base-uri \'none\'; object-src \'none\'; frame-src \'none\'"><title>Prévia</title><style>* ,*::before,*::after{box-sizing:border-box}html{width:100%;max-width:100%;overflow-x:hidden}body{font:17px/1.75 system-ui,sans-serif;color:#202939;margin:0;padding:clamp(12px,3vw,24px);width:100%;max-width:780px;margin-inline:auto;overflow-wrap:anywhere}img,video,iframe,svg{max-width:100%;height:auto}pre,code{white-space:pre-wrap;overflow-wrap:anywhere}h1,h2,h3{line-height:1.25;color:#101828}h1{font-size:2rem}h2{font-size:1.5rem;margin-top:2rem}p{margin:1rem 0}a{color:#175cd3;text-decoration:underline}table{border-collapse:collapse;max-width:100%;display:block;overflow:auto}th,td{border:1px solid #d0d5dd;padding:8px}blockquote{border-left:4px solid #98a2b3;margin:1rem 0;padding:.5rem 1rem;color:#475467}li{margin:.4rem 0}figure[data-editorial-media]{margin:1.5rem 0}figure[data-editorial-media] img{display:block;width:100%;height:auto;object-fit:contain;border-radius:12px}figure[data-editorial-media] figcaption{font-size:.9rem;color:#667085;margin-top:.5rem}.ed-carousel__track{overflow-x:auto;overscroll-behavior-inline:contain}.ed-carousel__track ul{display:flex;gap:1rem;list-style:none;padding:0}.ed-carousel__track li{flex:0 0 min(80%,300px);border:1px solid #d0d5dd;border-radius:12px;padding:1rem}.ed-chips ul{display:flex;flex-wrap:wrap;gap:.5rem;list-style:none;padding:0}.ed-chips li{border:1px solid #d0d5dd;border-radius:999px;padding:.2rem .75rem}.ed-component details{border:1px solid #d0d5dd;border-radius:10px;padding:.75rem;margin:.5rem 0}</style><style>@media(max-width:640px){body{padding:12px;font-size:16px}h1{font-size:1.7rem}h2{font-size:1.3rem}table{font-size:.9rem}th,td{padding:6px}}@media(min-width:641px) and (max-width:900px){body{padding:18px}}</style><style>' + (preview.globalCss || '') + (preview.designTokensCss || '') + '</style></head><body>' + preview.renderedHtml + '</body></html>';
      $('editorialPreview').srcdoc = previewCss;
      $('htmlDocument').value = preview.renderedHtml;
      $('previewPanel').hidden = false;
      $('draftSaveStatus').textContent = 'Selecione o blog de destino e salve quando estiver satisfeito com a prévia.';
    } catch (error) {
      $('validationStatus').textContent = 'Resposta inválida ou insegura: ' + error.message;
    }
  });

  function setPreviewViewport(width, selected) {
    const frame = $('editorialPreview');
    frame.style.width = width ? width + 'px' : '100%';
    frame.style.maxWidth = '100%';
    frame.style.marginInline = width ? 'auto' : '0';
    for (const id of ['previewMobile','previewTablet','previewDesktop']) {
      const button = $(id);
      const active = id === selected;
      button.setAttribute('aria-pressed', String(active));
    }
  }
  $('previewMobile').addEventListener('click', () => setPreviewViewport(390, 'previewMobile'));
  $('previewTablet').addEventListener('click', () => setPreviewViewport(768, 'previewTablet'));
  $('previewDesktop').addEventListener('click', () => setPreviewViewport(null, 'previewDesktop'));
  async function loadEditorialDrafts() {
    const list = $('editorialDraftList');
    list.textContent = 'Carregando rascunhos…';
    try {
      const response = await fetch('/api/editorial/drafts', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar a biblioteca.');
      list.replaceChildren();
      if (!data.drafts?.length) { list.textContent = 'Nenhum rascunho salvo ainda.'; return; }
      for (const draft of data.drafts) {
        const item = document.createElement('div');
        item.className = 'draft-list-item';
        const label = document.createElement('span');
        label.textContent = draft.title + ' — ' + draft.blog_name + ' — ' + (draft.content_type === 'page' ? 'Página' : 'Artigo');
        const open = document.createElement('button');
        open.type = 'button'; open.className = 'secondary-button'; open.textContent = 'Abrir';
        open.addEventListener('click', async () => {
          try {
            const detailResponse = await fetch('/api/editorial/drafts/' + encodeURIComponent(draft.id), { credentials: 'same-origin', cache: 'no-store' });
            const detail = await detailResponse.json().catch(() => ({}));
            if (!detailResponse.ok) throw new Error(detail.message || detail.error || 'Falha ao abrir rascunho.');
            currentDraftId = String(detail.draft.id);
            $('exportEditorialDraft').disabled = false;
            $('editorialExportPanel').hidden = true;
            preserveLegacyAssets = Boolean(detail.draft.custom_css || detail.draft.custom_js);
            $('contentType').value = detail.draft.content_type;
            $('blogSelect').value = detail.draft.blog_id;
            $('claudeResponse').value = JSON.stringify(detail.draft.content_json, null, 2);
            $('customCss').value = detail.draft.custom_css || '';
            $('customJs').value = detail.draft.custom_js || '';
            $('htmlDocument').value = detail.draft.rendered_html || '';
            validatedContent = detail.draft.content_json;
            $('validationStatus').textContent = 'Rascunho carregado. Confira a prévia antes de salvar novas alterações.';
            $('previewPanel').hidden = true;
            $('validateResponse').click();
            await loadEditorialDraftVersions(currentDraftId);
            window.scrollTo({ top: $('claudeResponse').getBoundingClientRect().top + window.scrollY - 20, behavior: 'smooth' });
          } catch (error) { $('draftSaveStatus').textContent = error.message; }
        });
        item.append(label, open); list.append(item);
      }
    } catch (error) { list.textContent = error.message; }
  }
  async function loadEditorialDraftVersions(draftId) {
    const root = $('editorialVersionHistory');
    root.hidden = false;
    root.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Histórico de versões';
    root.appendChild(heading);
    try {
      const response = await fetch('/api/editorial/drafts/' + encodeURIComponent(draftId) + '/versions', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar o histórico.');
      if (!data.versions?.length) {
        appendText(root, 'p', 'Nenhuma versão encontrada para este rascunho.');
        return;
      }
      for (const version of data.versions) {
        const snapshot = version.snapshot || {};
        const row = document.createElement('div');
        row.className = 'version-history-item';
        const details = document.createElement('p');
        const date = version.created_at ? new Date(version.created_at).toLocaleString('pt-BR') : 'data indisponível';
        details.textContent = 'Versão ' + version.version_no + ' · ' + date + ' · ' + (snapshot.title || 'Sem título');
        const load = document.createElement('button');
        load.type = 'button';
        load.className = 'secondary-button';
        load.textContent = 'Carregar esta versão';
        load.addEventListener('click', () => {
          if (!snapshot.content_json) {
            $('draftSaveStatus').textContent = 'Esta versão não contém o conteúdo estruturado esperado.';
            return;
          }
          currentDraftId = String(draftId);
          $('exportEditorialDraft').disabled = false;
          $('editorialExportPanel').hidden = true;
          preserveLegacyAssets = Boolean(snapshot.custom_css || snapshot.custom_js);
          $('contentType').value = snapshot.content_type || 'article';
          $('claudeResponse').value = JSON.stringify(snapshot.content_json, null, 2);
          $('customCss').value = snapshot.custom_css || '';
          $('customJs').value = snapshot.custom_js || '';
          $('htmlDocument').value = snapshot.rendered_html || '';
          validatedContent = snapshot.content_json;
          $('validateResponse').click();
          $('draftSaveStatus').textContent = 'Versão ' + version.version_no + ' carregada. Ao salvar, ela será preservada como uma nova versão, sem apagar as anteriores.';
        });
        row.append(details, load);
        root.appendChild(row);
      }
    } catch (error) {
      appendText(root, 'p', error.message);
    }
  }

  $('saveEditorialDraft').addEventListener('click', async () => {
    if (!validatedContent) { $('draftSaveStatus').textContent = 'Valide a resposta do Claude antes de salvar.'; return; }
    const blogId = $('blogSelect').value;
    if (!blogId) { $('draftSaveStatus').textContent = 'Selecione o blog de destino antes de salvar.'; return; }
    $('saveEditorialDraft').disabled = true;
    $('draftSaveStatus').textContent = 'Salvando rascunho privado…';
    try {
      const payload = { blogId, content: validatedContent, assetLibraryVersionId: previewAssetLibraryVersionId, assetLibraryVersionSelected: true, htmlArchitectureVersionId: previewHtmlArchitectureVersionId };
      // Legacy CSS/JS are sent only when editing an older draft that already had them.
      // New drafts use the shared, version-pinned global library exclusively.
      if (preserveLegacyAssets) {
        payload.customCss = $('customCss').value;
        payload.customJs = $('customJs').value;
      }
      const data = currentDraftId
        ? await api('/editorial/drafts/' + encodeURIComponent(currentDraftId), payload, 'PUT')
        : await api('/editorial/drafts', payload);
      currentDraftId = String(data.draft.id);
      $('exportEditorialDraft').disabled = false;
      $('editorialExportPanel').hidden = true;
      $('draftSaveStatus').textContent = 'Rascunho #' + data.draft.id + ' salvo. Versão ' + (data.version || 1) + ' preservada. Os componentes padrão usam a biblioteca global compartilhada; nada foi enviado ao Blogger.';
      await loadEditorialDrafts();
      await loadEditorialDraftVersions(currentDraftId);
    } catch (error) { $('draftSaveStatus').textContent = error.message; }
    finally { $('saveEditorialDraft').disabled = false; }
  });
  $('exportEditorialDraft').addEventListener('click', async () => {
    if (!currentDraftId) { $('editorialExportStatus').textContent = 'Salve o rascunho privado antes de preparar a exportação.'; return; }
    const button = $('exportEditorialDraft');
    button.disabled = true;
    $('editorialExportStatus').textContent = 'Preparando os arquivos separados a partir das versões fixadas…';
    try {
      const response = await fetch('/api/editorial/drafts/' + encodeURIComponent(currentDraftId) + '/export', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível preparar o pacote.');
      $('exportHtml').value = data.bundle.html || '';
      $('exportCss').value = data.bundle.css || '';
      $('exportJs').value = data.bundle.js || '';
      $('editorialExportPanel').hidden = false;
      $('editorialExportStatus').textContent = 'Pacote pronto. Biblioteca global v' + (data.bundle.asset_library_version_no || 'não vinculada') + '. HTML, CSS e JavaScript permanecem separados; nenhum código foi executado e nada foi publicado.';
    } catch (error) {
      $('editorialExportStatus').textContent = error.message;
    } finally { button.disabled = false; }
  });
  document.querySelectorAll('[data-copy-export]').forEach(button => {
    button.addEventListener('click', async () => {
      const field = $(button.dataset.copyExport);
      try {
        await navigator.clipboard.writeText(field.value);
        $('editorialExportStatus').textContent = 'Conteúdo copiado. Cole-o somente no local indicado.';
      } catch {
        field.focus(); field.select();
        $('editorialExportStatus').textContent = 'Selecione o conteúdo e use Copiar no menu do tablet.';
      }
    });
  });
  $('claudeResponse').addEventListener('input', () => { validatedContent = null; });
  $('refreshEditorialDrafts').addEventListener('click', loadEditorialDrafts);

  const requestedType = new URLSearchParams(window.location.search).get('type');
  if (['article', 'page'].includes(requestedType)) $('contentType').value = requestedType;
  async function loadGlobalAssetLibrary() {
    const status = $('globalAssetStatus');
    try {
      const response = await fetch('/api/editorial/asset-library', { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar a biblioteca global.');
      const active = data.active;
      $('globalCss').value = active?.css || '';
      $('globalJs').value = active?.js || '';
      $('globalDesignTokens').value = JSON.stringify(active?.design_tokens || {}, null, 2);
      status.textContent = active ? 'Versão global ativa: ' + active.version_no + '. Compartilhada pelos blogs conectados. Código armazenado sem execução na prévia.' : 'Ainda não existe uma versão global. Gere os arquivos uma única vez com Claude e cole-os aqui.';
      const history = $('globalAssetHistory');
      history.replaceChildren();
      for (const version of data.versions || []) {
        const row = document.createElement('p');
        row.textContent = 'Versão ' + version.version_no + (version.is_active ? ' — ativa' : ' — histórica') + ' · ' + new Date(version.created_at).toLocaleString('pt-BR');
        history.appendChild(row);
      }
    } catch (error) { status.textContent = error.message; }
  }

  let analyzedArchitectureReady = false;
  function invalidateArchitectureAnalysis() {
    analyzedArchitectureReady = false;
    $('saveHtmlArchitecture').disabled = true;
    $('htmlArchitecturePreview').hidden = true;
  }
  $('htmlArchitectureSource').addEventListener('input', invalidateArchitectureAnalysis);
  $('htmlArchitectureType').addEventListener('change', invalidateArchitectureAnalysis);

  $('analyzeHtmlArchitecture').addEventListener('click', async () => {
    const status = $('htmlArchitectureStatus');
    const html = $('htmlArchitectureSource').value;
    $('analyzeHtmlArchitecture').disabled = true;
    invalidateArchitectureAnalysis();
    status.textContent = 'Examinando a estrutura em memória. O texto do exemplo não será armazenado…';
    try {
      const data = await api('/editorial/html-architecture/analyze', {
        html, contentType: $('htmlArchitectureType').value
      });
      const architecture = data.architecture;
      $('htmlArchitectureInventory').textContent = JSON.stringify({
        content_type: architecture.content_type,
        inventory: architecture.inventory,
        structure_preview: architecture.structure.slice(0, 12),
        structure_sha256: architecture.structure_sha256,
        source_html_stored: false,
        source_text_stored: false
      }, null, 2);
      $('htmlArchitecturePreview').hidden = false;
      analyzedArchitectureReady = true;
      $('saveHtmlArchitecture').disabled = false;
      status.textContent = 'Estrutura examinada: ' + architecture.inventory.element_count + ' elementos e ' +
        architecture.inventory.detected_components.length + ' classes de componentes reconhecidas. Nenhum texto editorial, link ou URL de imagem foi incluído no resultado.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      $('analyzeHtmlArchitecture').disabled = false;
    }
  });

  $('saveHtmlArchitecture').addEventListener('click', async () => {
    const status = $('htmlArchitectureStatus');
    if (!analyzedArchitectureReady) {
      status.textContent = 'Examine a arquitetura novamente antes de salvar.';
      return;
    }
    $('saveHtmlArchitecture').disabled = true;
    status.textContent = 'Salvando somente a arquitetura extraída em uma nova versão…';
    try {
      const data = await api('/editorial/html-architecture', {
        html: $('htmlArchitectureSource').value,
        contentType: $('htmlArchitectureType').value
      });
      analyzedArchitectureReady = false;
      status.textContent = 'Arquitetura v' + data.active.version_no + ' salva e compartilhada. HTML original e textos editoriais não foram armazenados.';
      await loadHtmlArchitecture();
    } catch (error) {
      status.textContent = error.message;
      $('saveHtmlArchitecture').disabled = false;
    }
  });

  async function loadHtmlArchitecture() {
    const history = $('htmlArchitectureHistory');
    try {
      const response = await fetch('/api/editorial/html-architecture', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar a arquitetura salva.');
      history.replaceChildren();
      activeArchitectureSummary = data.active ? {
        version: data.active.version_no,
        scope: data.active.content_type,
        element_count: data.active.inventory?.element_count || 0,
        tag_counts: data.active.inventory?.tag_counts || {},
        detected_components: data.active.inventory?.detected_components || []
      } : null;
      if (data.active) {
        const active = document.createElement('p');
        active.textContent = 'Arquitetura ativa v' + data.active.version_no + ' — ' +
          (data.active.content_type === 'both' ? 'artigos e páginas' : data.active.content_type === 'page' ? 'páginas' : 'artigos') +
          ' · ' + data.active.inventory.element_count + ' elementos. Compartilhada pelos blogs conectados.';
        history.appendChild(active);
      } else {
        const empty = document.createElement('p');
        empty.textContent = 'Nenhuma arquitetura modelo foi salva ainda.';
        history.appendChild(empty);
      }
      for (const version of data.versions || []) {
        const row = document.createElement('p');
        row.textContent = 'Versão ' + version.version_no + (version.is_active ? ' — ativa' : ' — histórica') +
          ' · ' + version.content_type + ' · ' + new Date(version.created_at).toLocaleString('pt-BR');
        history.appendChild(row);
      }
    } catch (error) {
      history.textContent = error.message;
    }
  }

  function buildGlobalAssetsClaudePrompt() {
    const architecture = activeArchitectureSummary
      ? JSON.stringify(activeArchitectureSummary, null, 2)
      : 'Ainda não há arquitetura HTML salva. Projete estilos e comportamentos globais para os componentes semânticos descritos abaixo, sem inventar classes específicas de um único artigo.';
    return [
      '# Tarefa técnica única — biblioteca global CSS + JavaScript do Blogger SEO Intelligence',
      'Crie dois arquivos complementares e reutilizáveis: um CSS global e um JavaScript global. Eles serão particulares desta conta e reutilizados em todos os blogs conectados a ela e em TODOS os artigos e páginas. Esta tarefa acontece uma única vez; não gere novamente CSS/JS em cada conteúdo.',
      'O HTML de cada artigo/página é produzido separadamente pelo renderizador editorial. O conteúdo usa a raiz [data-editorial-root], tags semânticas, classes da arquitetura estrutural salva e componentes declarativos com atributos data-editorial-component.',
      'CSS: todo seletor deve começar por [data-editorial-root] (inclusive dentro de @media). Não use seletores globais fora dessa raiz. Use layout fluido e responsivo para desktop, tablet e celular; grids/colunas devem empilhar em telas estreitas; imagens e tabelas não podem causar overflow; foco visível, contraste, tipografia legível e alvos de toque acessíveis.',
      'JavaScript: implemente progressive enhancement somente para elementos existentes dentro de [data-editorial-root]. Use event delegation ou inicialização idempotente; não duplique listeners ao reexecutar; suporte teclado e toque; não use dependências externas, CDN, rede, fetch, cookies, armazenamento de credenciais, eval, Function, import dinâmico ou service worker. Não injete HTML arbitrário nem crie conteúdo editorial.',
      'Compatibilidade esperada: componentes data-editorial-component carousel, quiz, tabs, chips, disclosure e calculator; imagens responsivas; tabelas; sumários; navegação e cartões. Se um componente não tiver marcação/atributos suficientes, não invente comportamento nem altere o HTML.',
      'Restrições do validador da biblioteca: CSS até 100 KB, sem @import, url(), expression() ou javascript:, e regras limitadas a @media, @supports e @container; JS até 100 KB, sem tags script, eval, new Function, import(), importScripts() ou document.cookie. Entregue código puro, sem cercas Markdown dentro dos blocos.',
      'Não inclua HTML de página, textos, títulos, links, URLs, CSS inline, nem código específico de um artigo. Não crie um novo CSS/JS por artigo.',
      'Arquitetura e inventário ativos (referência estrutural, não conteúdo):',
      architecture,
      'Componentes declarativos suportados: carousel, quiz, tabs, chips, disclosure e calculator. Aplique estilo/comportamento somente quando os atributos existentes forem suficientes.',
      'Formato da resposta: primeiro um bloco identificado como GLOBAL_CSS contendo apenas CSS; depois um bloco identificado como GLOBAL_JAVASCRIPT contendo apenas JavaScript. Ao final, liste brevemente como colar cada arquivo nos campos correspondentes da Biblioteca global. Não publique nem faça chamadas a serviços.'
    ].join('\n\n');
  }

  $('prepareGlobalAssetsPrompt').addEventListener('click', () => {
    $('globalAssetsClaudePrompt').value = buildGlobalAssetsClaudePrompt();
    $('globalAssetsPromptStatus').textContent = 'Prompt técnico único preparado. Copie para Claude, peça os dois arquivos uma vez e cole os resultados nos campos globais acima.';
  });
  $('copyGlobalAssetsPrompt').addEventListener('click', async () => {
    const value = $('globalAssetsClaudePrompt').value.trim();
    if (!value) { $('globalAssetsPromptStatus').textContent = 'Prepare o prompt antes de copiar.'; return; }
    try {
      await navigator.clipboard.writeText(value);
      $('globalAssetsPromptStatus').textContent = 'Prompt copiado. Envie ao Claude uma única vez; depois cole CSS e JavaScript nos campos globais.';
    } catch {
      $('globalAssetsClaudePrompt').focus();
      $('globalAssetsClaudePrompt').select();
      $('globalAssetsPromptStatus').textContent = 'Selecione o prompt e use Copiar no menu do tablet.';
    }
  });

  $('saveGlobalAssets').addEventListener('click', async () => {
    const status = $('globalAssetStatus');
    let designTokens;
    try { designTokens = JSON.parse($('globalDesignTokens').value || '{}'); }
    catch { status.textContent = 'Tokens visuais em JSON inválido.'; return; }
    $('saveGlobalAssets').disabled = true;
    status.textContent = 'Salvando uma nova versão global…';
    try {
      const data = await api('/editorial/asset-library', { css: $('globalCss').value, js: $('globalJs').value, design_tokens: designTokens });
      status.textContent = 'Versão global ' + data.active.version_no + ' salva. A versão anterior continua preservada no histórico.';
      await loadGlobalAssetLibrary();
    } catch (error) { status.textContent = error.message; }
    finally { $('saveGlobalAssets').disabled = false; }
  });

  loadGlobalAssetLibrary();
  loadHtmlArchitecture();
  loadBlogs();
  loadEditorialDrafts();
})();
