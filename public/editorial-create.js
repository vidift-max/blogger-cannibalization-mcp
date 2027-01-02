(() => {
  const $ = id => document.getElementById(id);
  function updateCombinedPromptCopyState() {
    const button = $('copyBothPrompts');
    const research = $('chatgptResearchResult')?.value.trim() || '';
    const researchIsInClaudeBrief = !research || research === claudeBriefResearchSnapshot;
    if (button) button.disabled = !($('claudePrompt')?.value.trim() && researchIsInClaudeBrief);
  }
  let validatedContent = null;
  let currentDraftId = null;
  let mediaServiceReady = false;
  let previewAssetLibraryVersionId = null;
  let previewHtmlArchitectureVersionId = null;
  let preserveLegacyAssets = false;
  let knownBlogs = [];
  let persistedSelectedBlogId = null;
  let feedMonitorReady = false;
  let currentResearchSessionId = null;
  let claudeBriefResearchSnapshot = '';
  const requestedCreateType = new URLSearchParams(window.location.search).get('type');
  if (['article', 'page'].includes(requestedCreateType) && $('contentType')) {
    $('contentType').value = requestedCreateType;
  }
  if ($('contentTypeLabel')) $('contentTypeLabel').textContent = $('contentType')?.value === 'page'
    ? 'Tipo definido pela origem: Página' : 'Tipo definido pela origem: Artigo';
  if ($('htmlArchitectureType')) $('htmlArchitectureType').value = $('contentType')?.value === 'page' ? 'page' : 'article';
  $('contentType')?.addEventListener('change', () => {
    if ($('htmlArchitectureType')) $('htmlArchitectureType').value = $('contentType').value === 'page' ? 'page' : 'article';
    if (typeof invalidateArchitectureAnalysis === 'function') invalidateArchitectureAnalysis();
  });
  $('intelligenceModeOptions')?.addEventListener('change', () => {
    const mode = document.querySelector('input[name="intelligenceMode"]:checked')?.value || 'standard';
    if ($('intelligenceModeStatus')) $('intelligenceModeStatus').textContent = mode === 'advanced'
      ? 'Inteligência superior selecionada. O ChatGPT deverá verificar catálogo, tema, scripts e evidências do AdSense antes de propor recursos especiais.'
      : 'Inteligência normal selecionada. A criação mantém SEO e verificações básicas, sem acrescentar scripts especiais por iniciativa própria.';
    if ($('chatgptPrompt')) $('chatgptPrompt').value = '';
    if ($('claudePrompt')) $('claudePrompt').value = '';
    updateCombinedPromptCopyState();
    if ($('chatgptPromptStatus')) $('chatgptPromptStatus').textContent = 'O modo mudou. Prepare novamente os prompts.';
    if ($('packageStatus')) $('packageStatus').textContent = 'O modo mudou. Gere novamente o briefing.';
  });
  async function showEditorialMcpLinkWhenReady() {
    const container = $('editorialMcpLink');
    if (!container) return;
    const status = $('editorialMcpStatus');
    try {
      const [authorizationResponse, resourceResponse] = await Promise.all([
        fetch('/.well-known/oauth-authorization-server', { cache: 'no-store' }),
        fetch('/.well-known/oauth-protected-resource/mcp', { cache: 'no-store' })
      ]);
      if (!authorizationResponse.ok || !resourceResponse.ok) throw new Error('oauth_discovery_unavailable');
      const [authorization, resource] = await Promise.all([
        authorizationResponse.json(),
        resourceResponse.json()
      ]);
      const requiredScopes = ['editorial:catalog:read', 'editorial:sync:read'];
      const discoveryReady = Boolean(
        authorization.issuer &&
        authorization.authorization_endpoint &&
        authorization.token_endpoint &&
        authorization.registration_endpoint &&
        authorization.scopes_supported?.includes('offline_access') &&
        requiredScopes.every(scope => authorization.scopes_supported?.includes(scope)) &&
        resource.resource === window.location.origin + '/mcp' &&
        resource.authorization_servers?.includes(authorization.issuer) &&
        requiredScopes.every(scope => resource.scopes_supported?.includes(scope))
      );
      if (status) status.textContent = discoveryReady
        ? 'OAuth do MCP publicado e pronto para conexão. Adicione o endereço na plataforma de IA e conclua a autorização para consultar o catálogo.'
        : 'O servidor respondeu, mas a descoberta OAuth ainda não passou em todas as verificações. Você ainda pode copiar o endereço.';
    } catch {
      if (status) status.textContent = 'Não foi possível verificar a descoberta OAuth agora. Você ainda pode copiar o endereço.';
    }
  }
  showEditorialMcpLinkWhenReady();
  $('copyEditorialMcpEndpoint')?.addEventListener('click', async () => {
    const link = $('editorialMcpEndpoint');
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.href);
      $('copyEditorialMcpEndpoint').textContent = 'Copiado';
      if ($('editorialMcpStatus')) $('editorialMcpStatus').textContent = 'Endereço copiado. No ChatGPT web, use Plugins → + → Adicionar servidor MCP personalizado e cole no campo de URL; depois conclua a autorização OAuth.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(link);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if ($('editorialMcpStatus')) $('editorialMcpStatus').textContent = 'Selecione o endereço acima e use Copiar no menu do tablet; depois cole-o no campo de URL ao adicionar um servidor MCP personalizado no ChatGPT web, se sua conta oferecer esse recurso.';
    }
  });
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
  let wizardProgressTimer = null;
  let latestWizardState = null;
  window.saveEditorialWizardProgress = wizardState => {
    latestWizardState = wizardState;
    if (wizardProgressTimer !== null) window.clearTimeout(wizardProgressTimer);
    wizardProgressTimer = window.setTimeout(async () => {
      wizardProgressTimer = null;
      const blogId = $('blogSelect')?.value;
      if (!currentResearchSessionId || !blogId || !latestWizardState) return;
      try {
        await api('/editorial/research-sessions/' + encodeURIComponent(currentResearchSessionId), {
          blogId, wizardState: latestWizardState
        }, 'PATCH');
      } catch (error) {
        if ($('packageStatus')) $('packageStatus').textContent = 'O progresso ficou salvo nesta sessão do navegador, mas a sincronização privada falhou: ' + error.message;
      }
    }, 700);
  };
  async function readFeedMonitor(blogId) {
    const response = await fetch('/api/blogs/' + encodeURIComponent(blogId) + '/feed-monitor', {
      credentials: 'same-origin', cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível verificar o monitoramento.');
    return data;
  }
  async function loadResearchSessionHistory() {
    const root = $('researchSessionHistory');
    const blogId = $('blogSelect')?.value;
    if (!root) return;
    root.replaceChildren();
    if (!blogId) { root.textContent = 'Selecione um Blogger para ver o histórico privado de pesquisas.'; return; }
    try {
      const response = await fetch('/api/editorial/research-sessions?blogId=' + encodeURIComponent(blogId), {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível carregar o histórico.');
      const heading = document.createElement('strong');
      heading.textContent = 'Histórico salvo deste Blogger (' + (data.sessions || []).length + ')';
      root.appendChild(heading);
      for (const session of (data.sessions || [])) {
        const item = document.createElement('div');
        item.className = 'research-session-item';
        const description = document.createElement('p');
        const date = session.updated_at ? new Date(session.updated_at).toLocaleString() : '';
        description.textContent = (session.topic || 'Pesquisa sem assunto') + ' — ' +
          (session.content_type === 'page' ? 'Página' : 'Artigo') + ' — ' +
          session.status + (date ? ' — ' + date : '');
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'secondary-button';
        restore.textContent = 'Reabrir esta pesquisa';
        restore.dataset.researchSessionId = session.id;
        item.append(description, restore);
        root.appendChild(item);
      }
      if (!data.sessions?.length) {
        const empty = document.createElement('p');
        empty.textContent = 'Nenhuma pesquisa salva para este Blogger ainda.';
        root.appendChild(empty);
      }
    } catch (error) { root.textContent = error.message; }
  }
  async function restoreResearchSession(sessionId) {
    const blogId = $('blogSelect')?.value;
    if (!blogId || !sessionId) return;
    const response = await fetch('/api/editorial/research-sessions/' + encodeURIComponent(sessionId) +
      '?blogId=' + encodeURIComponent(blogId), {
      credentials: 'same-origin', cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível reabrir esta pesquisa.');
    const session = data.session;
    if (!session || String(session.blog_id) !== String(blogId)) throw new Error('A pesquisa não pertence ao Blogger selecionado.');
    const selections = session.selections || {};
    $('topic').value = session.topic || '';
    $('contentType').value = session.content_type || 'article';
    const savedDateMode = selections.dateMode || selections.date_mode || 'today';
    $('researchDateMode').value = savedDateMode;
    $('researchSpecificDate').value = selections.date || selections.specificDate || selections.specific_date || '';
    $('researchDateStart').value = selections.dateStart || selections.date_start || '';
    $('researchDateEnd').value = selections.dateEnd || selections.date_end || '';
    updateResearchDateVisibility();
    $('researchLanguage').value = selections.language || 'English';
    $('researchCategory').value = selections.category || 'Finance';
    $('researchContentType').value = selections.researchContentType || selections.content_type || 'news';
    $('researchMarket').value = selections.market || 'United States';
    $('researchExtra').value = selections.extraInstructions || selections.extra_instructions || '';
    $('imagePlan').value = selections.imagePlan || selections.image_plan || 'hero';
    $('imagePlan').dispatchEvent(new Event('change'));
    $('chatgptPrompt').value = session.chatgpt_prompt || '';
    $('chatgptResearchResult').value = session.chatgpt_result || '';
    $('claudePrompt').value = session.claude_prompt || '';
    currentResearchSessionId = String(session.id);
    if (selections.wizardState) {
      document.dispatchEvent(new CustomEvent('editorial:restore-wizard-state', { detail: selections.wizardState }));
    }
    claudeBriefResearchSnapshot = ($('chatgptResearchResult').value || '').trim();
    updateCombinedPromptCopyState();
    if ($('chatgptResearchResultStatus')) $('chatgptResearchResultStatus').textContent =
      session.status === 'claude_brief_ready'
        ? 'Pesquisa e briefing Claude restaurados do histórico.'
        : 'Pesquisa restaurada. Atualize o briefing Claude se ainda não tiver sido gerado.';
    if ($('chatgptPromptStatus')) $('chatgptPromptStatus').textContent = 'Prompt restaurado do histórico salvo.';
    if ($('packageStatus')) $('packageStatus').textContent = 'Pesquisa recuperada para o Blogger selecionado. Confira os campos antes de continuar.';
  }

  $('researchSessionHistory').addEventListener('click', async event => {
    const button = event.target.closest('button[data-research-session-id]');
    if (!button) return;
    button.disabled = true;
    try { await restoreResearchSession(button.dataset.researchSessionId); }
    catch (error) { $('packageStatus').textContent = error.message; }
    finally { button.disabled = false; }
  });
  async function refreshFeedMonitor() {
    const selectedBlogId = $('blogSelect').value;
    const status = $('feedMonitorStatus');
    const button = $('enableFeedMonitor');
    const generateButton = $('generateChatGptPrompt');
    feedMonitorReady = false;
    button.disabled = true;
    generateButton.disabled = true;
    if (!knownBlogs.length) {
      status.textContent = 'Nenhum blog foi carregado. Não é possível liberar a pesquisa.';
      return false;
    }
    if (!selectedBlogId) {
      status.textContent = 'Selecione um Blogger de destino. A análise editorial e o monitoramento serão limitados a esse blog.';
      button.textContent = 'Selecione um Blogger primeiro';
      return false;
    }
    status.textContent = 'Verificando o monitoramento do Blogger selecionado…';
    try {
      const targets = knownBlogs.filter(blog => String(blog.id) === String(selectedBlogId));
      if (targets.length !== 1) throw new Error('O blog selecionado não foi encontrado.');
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
        status.textContent = 'Monitoramento automático ATIVADO para ' + targets[0].name + '. A análise cobre somente os artigos e páginas desse Blogger.';
        button.textContent = 'Monitoramento já está ativado';
        button.disabled = true;
        generateButton.disabled = false;
      } else {
        status.textContent = disabled.length + ' de ' + targets.length + ' blogs estão sem monitoramento ou sem verificação inicial concluída. Ative e conclua a análise antes de preparar ou copiar o prompt.'
          + (selectedBlogId ? '' : ' A recomendação automática exige todos os blogs ativos.');
        button.textContent = 'Ativar monitoramento deste blog';
        button.disabled = false;
      }
      return feedMonitorReady;
    } catch (error) {
      status.textContent = error.message + ' A preparação do prompt permanece bloqueada.';
      return false;
    }
  }
  function invalidateEditorialSelectionState(reason) {
    // Always invalidate the draft/media attachment context, even when no prompt text exists.
    // A saved draft belongs to the previous Blogger and must never survive a selection change.
    $('chatgptPrompt').value = '';
    currentResearchSessionId = null;
    $('chatgptResearchResult').value = '';
    updateCombinedPromptCopyState();
    $('claudePrompt').value = '';
    $('claudeResponse').value = '';
    $('briefPanel').hidden = true;
    $('catalogSummary').textContent = '';
    $('briefSummary').replaceChildren();
    $('catalogReview').replaceChildren();
    $('chatgptPromptStatus').textContent = reason + ' Gere novamente o prompt para usar as escolhas atuais.';
    $('chatgptResearchResultStatus').textContent = 'A resposta anterior foi limpa porque pertencia às escolhas anteriores.';
    $('packageStatus').textContent = reason + ' Gere novamente o briefing para atualizar a análise editorial.';
    validatedContent = null;
    currentDraftId = null;
    previewAssetLibraryVersionId = null;
    previewHtmlArchitectureVersionId = null;
    $('previewPanel').hidden = true;
    $('editorialPreview').srcdoc = '';
    $('htmlDocument').value = '';
    $('validationPreview').hidden = true;
  }
  $('chatgptResearchResult').addEventListener('input', updateCombinedPromptCopyState);
  $('blogSelect').addEventListener('change', async () => {
    // A prompt, research response or preview belongs to exactly one persisted Blogger.
    invalidateEditorialSelectionState('Blogger alterado.');
    const selectedBlogId = $('blogSelect').value;
    if (!selectedBlogId) {
      $('blogSelect').value = persistedSelectedBlogId || '';
      return;
    }
    $('feedMonitorStatus').textContent = 'Salvando Blogger selecionado…';
    try {
      await api('/blogs/selected', { blogId: selectedBlogId }, 'PUT');
      persistedSelectedBlogId = selectedBlogId;
      await refreshFeedMonitor();
      await loadHtmlArchitecture();
      await loadResearchSessionHistory();
      await loadEditorialDrafts();
      await refreshEditorialMediaReadiness();
    } catch (error) {
      $('blogSelect').value = persistedSelectedBlogId || '';
      $('feedMonitorStatus').textContent = error.message +
        ' A seleção não foi confirmada no servidor; a escolha anterior foi restaurada.';
      $('generateChatGptPrompt').disabled = true;
    }
  });
  for (const id of ['topic','contentType','researchDateMode','researchSpecificDate','researchDateStart','researchDateEnd','researchLanguage','researchCategory','researchContentType','researchMarket','researchExtra']) {
    const control = $(id);
    control.addEventListener(control.tagName === 'SELECT' || control.type === 'date' ? 'change' : 'input', () => {
      invalidateEditorialSelectionState('As opções de pesquisa foram alteradas.');
    });
  }
  $('enableFeedMonitor').addEventListener('click', async () => {
    const selectedBlogId = $('blogSelect').value;
    const targets = knownBlogs.filter(blog => String(blog.id) === String(selectedBlogId));
    const button = $('enableFeedMonitor');
    const status = $('feedMonitorStatus');
    if (!selectedBlogId || targets.length !== 1) {
      status.textContent = 'Selecione um único Blogger antes de ativar o monitoramento.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Ativando monitoramento e executando a verificação inicial…';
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
        option.dataset.blogUrl = blog.url || '';
        select.appendChild(option);
      }
      // Restore the account-level selection. A Blogger-style create link may
      // request a different owned blog; persist that choice before using it.
      const requestedBlogId = new URLSearchParams(window.location.search).get('blogId');
      const validRequested = requestedBlogId &&
        knownBlogs.some(blog => String(blog.id) === requestedBlogId);
      const savedBlogId = data.selectedBlogId == null ? '' : String(data.selectedBlogId);
      persistedSelectedBlogId = savedBlogId || null;
      const desiredBlogId = validRequested ? requestedBlogId : savedBlogId;
      if (desiredBlogId && knownBlogs.some(blog => String(blog.id) === desiredBlogId)) {
        select.value = desiredBlogId;
        if (desiredBlogId !== savedBlogId) {
          await api('/blogs/selected', { blogId: desiredBlogId }, 'PUT');
          persistedSelectedBlogId = desiredBlogId;
        }
      }
    } catch { $('packageStatus').textContent = 'Não foi possível carregar os blogs. Atualize a página e tente novamente.'; }
    await refreshFeedMonitor();
    await loadHtmlArchitecture();
    await loadResearchSessionHistory();
    await loadEditorialDrafts();
    await refreshEditorialMediaReadiness();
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


  function updateResearchDateVisibility() {
    const mode = $('researchDateMode').value;
    $('specificDateWrap').hidden = mode !== 'specific';
    $('dateRangeStartWrap').hidden = mode !== 'range';
    $('dateRangeEndWrap').hidden = mode !== 'range';
  }
  $('researchDateMode').addEventListener('change', updateResearchDateVisibility);
  updateResearchDateVisibility();
  $('generateChatGptPrompt').addEventListener('click', async () => {
    const status = $('chatgptPromptStatus');
    $('generateChatGptPrompt').disabled = true;
    status.textContent = 'Confirmando o monitoramento do Blogger selecionado antes de preparar o prompt…';
    try {
      const selectedBlogId = $('blogSelect').value;
      const selectedBlogOption = $('blogSelect').selectedOptions?.[0];
      if (!selectedBlogId || !selectedBlogOption) throw new Error('Selecione o Blogger de destino antes de preparar o prompt.');
      if (!await refreshFeedMonitor()) throw new Error('Ative e conclua o monitoramento do Blogger selecionado antes de continuar.');
      status.textContent = 'Preparando o prompt com suas escolhas…';
      const data = await api('/editorial/chatgpt-prompt', {
        blogId: selectedBlogId,
        blogName: selectedBlogOption.textContent.trim(),
        blogUrl: selectedBlogOption.dataset.blogUrl || '',
        topic: $('topic').value.trim(),
        dateMode: $('researchDateMode').value,
        date: $('researchSpecificDate').value,
        dateStart: $('researchDateStart').value,
        dateEnd: $('researchDateEnd').value,
        language: $('researchLanguage').value,
        category: $('researchCategory').value,
        researchContentType: $('researchContentType').value,
        market: $('researchMarket').value,
        extraInstructions: $('researchExtra').value,
        intelligenceMode: document.querySelector('input[name="intelligenceMode"]:checked')?.value || 'standard',
        editorialContentType: $('contentType').value,
        imagePlan: $('imagePlan')?.value || 'hero'
      });
      $('chatgptPrompt').value = data.prompt_for_chatgpt;
      updateCombinedPromptCopyState();
      currentResearchSessionId = null;
      const savedSession = await api('/editorial/research-sessions', {
        blogId: selectedBlogId,
        topic: $('topic').value.trim(),
        contentType: $('contentType').value,
        chatgptPrompt: data.prompt_for_chatgpt,
        selections: {
          dateMode: $('researchDateMode').value,
          date: $('researchSpecificDate').value,
          dateStart: $('researchDateStart').value,
          dateEnd: $('researchDateEnd').value,
          language: $('researchLanguage').value,
          category: $('researchCategory').value,
          researchContentType: $('researchContentType').value,
          market: $('researchMarket').value,
          extraInstructions: $('researchExtra').value,
          imagePlan: $('imagePlan')?.value || 'hero'
        }
      });
      currentResearchSessionId = savedSession.session?.id || null;
      await loadResearchSessionHistory();
      status.textContent = 'Prompt pronto e salvo no histórico privado deste Blogger. Copie e envie ao ChatGPT. A consulta MCP continua limitada ao blog selecionado.';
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
      status.textContent = 'Cópia bloqueada: ative e conclua o monitoramento do Blogger selecionado.';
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

  async function generateClaudePackage() {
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
      if (rawSources) {
        // Aceita tanto a lista JSON estruturada quanto uma URL HTTPS por linha.
        // Isso evita exigir que usuários do tablet escrevam JSON manualmente.
        if (rawSources.startsWith('[')) {
          sources = JSON.parse(rawSources);
          if (!Array.isArray(sources)) throw new Error('O campo de fontes precisa conter uma lista.');
        } else {
          const urls = rawSources.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
          if (urls.length > 20) throw new Error('Informe no máximo 20 fontes.');
          sources = urls.map(value => {
            let parsed;
            try { parsed = new URL(value); } catch { throw new Error('Endereço inválido: ' + value); }
            if (parsed.protocol !== 'https:') throw new Error('Use somente endereços HTTPS: ' + value);
            return { title: parsed.hostname, publisher: parsed.hostname.replace(/^www\./, ''), url: parsed.href };
          });
        }
        if (sources.length > 20) throw new Error('Informe no máximo 20 fontes.');
      }
    } catch (error) {
      $('packageStatus').textContent = 'Fontes em formato inválido: ' + error.message;
      return;
    }
    const buttons = [$('generate'), $('refreshClaudeBriefWithChatGpt')];
    buttons.forEach(button => { if (button) button.disabled = true; });
    $('packageStatus').textContent = 'Consultando artigos e páginas somente do Blogger selecionado…';
    $('briefPanel').hidden = true;
    try {
      const selectedBlogId = $('blogSelect').value;
      if (!selectedBlogId) throw new Error('Selecione o Blogger de destino antes de preparar o pacote.');
      const researchContext = $('chatgptResearchResult')?.value || '';
      const data = await api('/editorial/claude-package', {
        topic, contentType: $('contentType').value,
        blogId: selectedBlogId,
        sources, researchContext,
        intelligenceMode: document.querySelector('input[name="intelligenceMode"]:checked')?.value || 'standard'
      });
      const pkg = data.package;
      $('claudePrompt').value = pkg.prompt_for_claude;
      claudeBriefResearchSnapshot = researchContext.trim();
      updateCombinedPromptCopyState();
      $('catalogSummary').textContent = data.catalog.documents + ' conteúdos analisados somente em ' + data.catalog.selected_blog.name + '. Fontes externas verificadas: ' + pkg.external_sources.length + '. Contexto do ChatGPT: ' + (pkg.chatgpt_research_context ? 'incluído para verificação' : 'não fornecido') + '.';
      $('briefSummary').replaceChildren();
      const recommendation = document.createElement('p');
      recommendation.textContent = 'Blogger de destino: ' + (pkg.recommended_blog?.name || 'Blogger selecionado');
      const related = document.createElement('p');
      related.textContent = 'Conteúdos relacionados encontrados: ' + pkg.related_documents.length;
      const conflicts = document.createElement('p');
      conflicts.textContent = 'Alertas de canibalização: ' + pkg.cannibalization_findings.length;
      const sync = document.createElement('p');
      sync.textContent = 'Sincronização do Blogger selecionado: ' + data.catalog.sync.map(blog => blog.name + ' — ' + (blog.fresh ? 'atualizado' : 'precisa sincronizar')).join(' | ');
      const sourceSummary = document.createElement('p');
      sourceSummary.textContent = 'Fontes externas: ' + (pkg.external_sources.length ? pkg.external_sources.map(source => source.publisher + ': ' + source.title).join(' | ') : 'nenhuma fonte HTTPS estruturada fornecida; Claude deverá sinalizar fatos que exigem pesquisa');
      $('briefSummary').append(recommendation, related, conflicts, sync, sourceSummary);
      renderEditorialReview(pkg);
      $('briefPanel').hidden = false;
      $('packageStatus').textContent = data.editorial_warning;
      if (currentResearchSessionId) {
        await api('/editorial/research-sessions/' + encodeURIComponent(currentResearchSessionId), {
          blogId: $('blogSelect').value,
          chatgptResult: researchContext,
          claudePrompt: pkg.prompt_for_claude
        }, 'PATCH');
      }
      if ($('chatgptResearchResultStatus')) $('chatgptResearchResultStatus').textContent = researchContext
        ? 'Resposta do ChatGPT incorporada ao briefing e salva no histórico privado. Confirme as fontes e alegações antes de usar.'
        : 'Nenhuma resposta do ChatGPT foi fornecida; o briefing usa o catálogo e as fontes estruturadas.';
    } catch (error) {
      $('packageStatus').textContent = error.message;
    } finally { buttons.forEach(button => { if (button) button.disabled = false; }); }
  }
  $('generate').addEventListener('click', generateClaudePackage);
  $('refreshClaudeBriefWithChatGpt').addEventListener('click', generateClaudePackage);
  $('copyPrompt').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('claudePrompt').value);
      $('packageStatus').textContent = 'Briefing copiado. Cole somente esse texto na conversa com Claude.';
    } catch {
      $('claudePrompt').focus(); $('claudePrompt').select();
      $('packageStatus').textContent = 'Selecione o texto e use Copiar no menu do tablet.';
    }
  });
  $('copyBothPrompts').addEventListener('click', async () => {
    const claude = $('claudePrompt').value.trim();
    const status = $('copyBothPromptsStatus');
    if (!claude || $('copyBothPrompts').disabled) {
      status.textContent = 'Atualize o briefing com o resultado mais recente do ChatGPT antes de copiar o pacote.';
      updateCombinedPromptCopyState();
      return;
    }
    try {
      await navigator.clipboard.writeText(claude);
      status.textContent = 'Pacote único copiado. Ele já reúne a pesquisa do ChatGPT, a arquitetura, as interações e as instruções de produção para o Claude.';
    } catch {
      const fallback = document.createElement('textarea');
      fallback.value = claude;
      fallback.setAttribute('readonly', '');
      fallback.style.position = 'fixed';
      fallback.style.opacity = '0';
      document.body.appendChild(fallback);
      fallback.select();
      const copied = document.execCommand('copy');
      fallback.remove();
      status.textContent = copied
        ? 'Pacote único copiado para o Claude.'
        : 'A cópia automática não foi permitida. Copie o conteúdo da caixa do briefing para Claude.';
    }
  });
  $('validateResponse').addEventListener('click', async () => {
    $('validationStatus').textContent = 'Validando…';
    $('validationPreview').hidden = true;
    try {
      const data = await api('/editorial/validate-claude-response', { response: $('claudeResponse').value, draftId: currentDraftId, customCss: $('customCss').value, customCssPosition: $('customCssPosition').value });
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
      document.dispatchEvent(new CustomEvent('editorial:validated'));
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
      const selectedBlogId = $('blogSelect')?.value;
      if (!selectedBlogId) { list.textContent = 'Selecione o Blogger ativo para consultar somente os rascunhos dele.'; return; }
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
            $('customCssPosition').value = detail.draft.custom_css_position || 'final';
            $('customJs').value = detail.draft.custom_js || '';
            $('htmlDocument').value = detail.draft.rendered_html || '';
            validatedContent = detail.draft.content_json;
            $('validationStatus').textContent = 'Rascunho carregado. Confira a prévia antes de salvar novas alterações.';
            $('previewPanel').hidden = true;
            $('validateResponse').click();
            await loadEditorialDraftVersions(currentDraftId);
      updateMediaUploadButtons();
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
          $('customCssPosition').value = snapshot.custom_css_position || 'final';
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
      const payload = {
        blogId, content: validatedContent,
        assetLibraryVersionId: previewAssetLibraryVersionId,
        assetLibraryVersionSelected: true,
        htmlArchitectureVersionId: previewHtmlArchitectureVersionId,
        customCss: $('customCss').value,
        customCssPosition: $('customCssPosition').value
      };
      // JavaScript stays global. Only preserve the legacy per-draft JS for older drafts.
      if (preserveLegacyAssets && $('customJs').value) payload.customJs = $('customJs').value;
      const data = currentDraftId
        ? await api('/editorial/drafts/' + encodeURIComponent(currentDraftId), payload, 'PUT')
        : await api('/editorial/drafts', payload);
      currentDraftId = String(data.draft.id);
      updateMediaUploadButtons();
      $('exportEditorialDraft').disabled = false;
      $('editorialExportPanel').hidden = true;
      $('draftSaveStatus').textContent = 'Rascunho #' + data.draft.id + ' salvo. Versão ' + (data.version || 1) + ' preservada. Os componentes padrão usam a biblioteca global compartilhada; nada foi enviado ao Blogger.';
      await loadEditorialDrafts();
      await loadEditorialDraftVersions(currentDraftId);
      document.dispatchEvent(new CustomEvent('editorial:draft-saved'));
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
      $('editorialExportStatus').textContent = 'Pacote pronto. Biblioteca global v' + (data.bundle.asset_library_version_no || 'não vinculada') + '. O CSS específico foi posicionado como ' + (data.bundle.draft_css_position || 'final') + ' dentro do HTML; o CSS/JavaScript global continuam separados. Nada foi publicado.';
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
  let analyzedArchitectureReady = false;
  let pendingExtractedAssets = null;
  function invalidateArchitectureAnalysis() {
    analyzedArchitectureReady = false;
    $('saveHtmlArchitecture').disabled = true;
    $('htmlArchitecturePreview').hidden = true;
  }
  $('htmlArchitectureSource').addEventListener('input', invalidateArchitectureAnalysis);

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
      pendingExtractedAssets = data.extractedAssets || null;
      $('htmlArchitectureInventory').textContent = JSON.stringify({
        content_type: architecture.content_type,
        inventory: architecture.inventory,
        extracted_assets: pendingExtractedAssets ? {
          css_block_count: pendingExtractedAssets.css_block_count,
          js_block_count: pendingExtractedAssets.js_block_count,
          css_char_count: pendingExtractedAssets.css_char_count,
          js_char_count: pendingExtractedAssets.js_char_count,
          external_css_requires_manual_source: pendingExtractedAssets.external_css_requires_manual_source,
          external_js_requires_manual_source: pendingExtractedAssets.external_js_requires_manual_source,
          external_css_count: pendingExtractedAssets.external_css_count,
          external_js_count: pendingExtractedAssets.external_js_count,
          inline_style_attributes_detected: pendingExtractedAssets.inline_style_attributes_detected,
          inline_style_rule_count: pendingExtractedAssets.inline_style_rule_count
        } : null,
        structure_preview: architecture.structure.slice(0, 12),
        structure_sha256: architecture.structure_sha256,
        source_html_stored: false,
        source_text_stored: false
      }, null, 2);
      $('htmlArchitecturePreview').hidden = false;
      analyzedArchitectureReady = true;
      $('saveHtmlArchitecture').disabled = false;
      const featureLabels = [
        ['has_hero_image', 'imagem principal'],
        ['has_image_preload', 'preload da imagem principal'],
        ['has_carousel', 'carrossel'],
        ['has_quiz', 'quiz'],
        ['has_interactive_scripts', 'scripts interativos'],
        ['has_responsive_rules', 'regras responsivas']
      ];
      const detectedFeatures = featureLabels
        .filter(([key]) => architecture.inventory[key] === true)
        .map(([, label]) => label);
      const extractedSummary = pendingExtractedAssets
        ? pendingExtractedAssets.css_block_count + ' blocos CSS e ' + pendingExtractedAssets.js_block_count + ' blocos JavaScript incorporados extraídos automaticamente. '
        : '';
      const externalWarning = pendingExtractedAssets && (pendingExtractedAssets.external_css_requires_manual_source || pendingExtractedAssets.external_js_requires_manual_source)
        ? 'Dependências externas detectadas: ' + pendingExtractedAssets.external_css_count + ' arquivo(s) CSS e ' + pendingExtractedAssets.external_js_count + ' JavaScript. Elas não foram incorporadas; por segurança, não baixamos nem executamos recursos externos automaticamente. A fidelidade visual/interativa pode ficar incompleta. '
        : '';
      const inlineStyleWarning = pendingExtractedAssets?.inline_style_attributes_detected
        ? 'Atributos style= foram convertidos em regras CSS globais vinculadas aos elementos estruturais. '
        : '';
      status.textContent = 'Estrutura examinada: ' + architecture.inventory.element_count + ' elementos e ' +
        architecture.inventory.detected_components.length + ' classes de componentes reconhecidas. ' +
        (detectedFeatures.length ? 'Recursos identificados: ' + detectedFeatures.join(', ') + '. ' : 'Nenhum recurso opcional foi identificado. ') +
        extractedSummary + externalWarning + inlineStyleWarning + 'O texto editorial e o HTML original não são armazenados.';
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
      pendingExtractedAssets = null;
      let assetStatus = '';
      if (data.globalAssets?.saved) {
        assetStatus = ' CSS/JavaScript incorporados também foram salvos na biblioteca global v' + data.globalAssets.version_no + '.';
      } else if (data.globalAssets?.warning) {
        assetStatus = ' ' + data.globalAssets.warning;
      } else if (data.extractedAssetsSummary?.cssBlocks || data.extractedAssetsSummary?.jsBlocks) {
        assetStatus = ' Os blocos foram identificados, mas não houve nova versão global para salvar.';
      }
      if (data.extractedAssetsSummary?.externalCss || data.extractedAssetsSummary?.externalJs) {
        assetStatus += ' Arquivos externos não foram baixados automaticamente.';
      }
      if (data.extractedAssetsSummary?.inlineStyleAttributes) {
        assetStatus += ' Alguns atributos style= foram identificados, mas ainda não convertidos em CSS global.';
      }
      status.textContent = 'Arquitetura v' + data.active.version_no + ' salva somente para o Blogger selecionado.' + assetStatus + ' HTML original e textos editoriais não foram armazenados.';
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
      const activeArchitectures = Object.values(data.active_by_scope || (data.active ? { [data.active.content_type]: data.active } : {}));
      const requestedScope = $('contentType')?.value === 'page' ? 'page' : 'article';
      window.editorialActiveArchitecture = activeArchitectures.find(item => item.content_type === requestedScope)
        || activeArchitectures.find(item => item.content_type === 'both') || data.active || null;
      if (activeArchitectures.length) {
        for (const item of activeArchitectures) {
          const active = document.createElement('p');
          const scopeLabel = item.content_type === 'both' ? 'artigos e páginas' : item.content_type === 'page' ? 'páginas' : 'artigos';
          active.textContent = 'Arquitetura ativa para ' + scopeLabel + ' · v' + item.version_no +
            ' · ' + (item.inventory?.element_count || 0) + ' elementos. Salva somente para este Blogger.';
          history.appendChild(active);
        }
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

  function updateMediaUploadButtons() {
    const selectedBlog = Boolean($('blogSelect')?.value);
    const savedDraft = Boolean(currentDraftId);
    const heroFile = $('heroImageFile')?.files?.[0];
    const inlineFile = $('inlineImageFile')?.files?.[0];
    if ($('uploadHeroImage')) $('uploadHeroImage').disabled =
      !mediaServiceReady || !selectedBlog || !savedDraft || !heroFile || !$('heroImageAlt').value.trim();
    if ($('uploadInlineImage')) $('uploadInlineImage').disabled =
      !mediaServiceReady || !selectedBlog || !savedDraft || !inlineFile ||
      !$('inlineImageAlt').value.trim() || !$('inlineImageSlotConfirmed').checked;
  }
  async function removeEditorialMedia(assetId, slot) {
    const isHero = slot === 'hero';
    const status = $(isHero ? 'heroImageFileStatus' : 'inlineImageFileStatus');
    if (!window.confirm('Remover esta imagem armazenada? A imagem deixará de entrar na próxima exportação.')) return;
    status.textContent = 'Removendo imagem armazenada…';
    try {
      const response = await fetch('/api/editorial/media/assets/' + encodeURIComponent(assetId), {
        method: 'DELETE', credentials: 'same-origin', cache: 'no-store',
        headers: { 'x-csrf-token': csrf() }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Não foi possível remover a imagem.');
      status.textContent = 'Imagem removida do armazenamento e do rascunho.';
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function uploadEditorialMedia(slot) {
    const isHero = slot === 'hero';
    const fileInput = $(isHero ? 'heroImageFile' : 'inlineImageFile');
    const altInput = $(isHero ? 'heroImageAlt' : 'inlineImageAlt');
    const status = $(isHero ? 'heroImageFileStatus' : 'inlineImageFileStatus');
    const button = $(isHero ? 'uploadHeroImage' : 'uploadInlineImage');
    const file = fileInput.files?.[0];
    const blogId = $('blogSelect')?.value;
    if (!currentDraftId) { status.textContent = 'Salve primeiro o rascunho privado; depois envie a imagem para ele.'; return; }
    if (!blogId || !file || !altInput.value.trim()) { status.textContent = 'Selecione o Blogger, o arquivo e preencha o texto ALT.'; return; }
    if (!isHero && !$('inlineImageSlotConfirmed').checked) { status.textContent = 'Confirme a posição da imagem intermediária antes de enviar.'; return; }
    const form = new FormData();
    form.append('file', file);
    form.append('slot', slot);
    form.append('blogId', blogId);
    form.append('draftId', currentDraftId);
    form.append('altText', altInput.value.trim());
    form.append('slotConfirmed', String(!isHero && $('inlineImageSlotConfirmed').checked));
    button.disabled = true;
    status.textContent = 'Validando os bytes e enviando para armazenamento durável…';
    try {
      const response = await fetch('/api/editorial/media/upload', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'x-csrf-token': csrf() }, body: form
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Não foi possível enviar a imagem.');
      const asset = data.asset;
      status.replaceChildren();
      const summary = document.createElement('span');
      summary.textContent = 'Imagem armazenada e vinculada ao rascunho. ' +
        asset.width + ' × ' + asset.height + ' px · WebP · ' + Math.ceil(asset.byte_size / 1024) + ' KB. ';
      const link = document.createElement('a');
      link.href = asset.public_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Abrir imagem';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary-button';
      remove.textContent = 'Remover imagem';
      remove.addEventListener('click', () => removeEditorialMedia(asset.id, slot));
      status.append(summary, link, remove);
      fileInput.value = '';
      document.dispatchEvent(new CustomEvent('editorial:media-uploaded', { detail: { slot } }));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      updateMediaUploadButtons();
    }
  }

  async function refreshEditorialMediaReadiness() {
    const status = $('mediaReadinessStatus');
    if (!status) return;
    mediaServiceReady = false;
    status.textContent = 'Verificando autenticação, banco, armazenamento e decodificador…';
    const uploadControls = ['uploadHeroImage', 'uploadInlineImage'];
    // Local file selection and ALT editing stay available even while durable storage is unavailable.
    // This lets the user prepare and inspect generated images before a draft exists.
    uploadControls.forEach(id => { if ($(id)) $(id).disabled = true; });
    try {
      const response = await fetch('/api/editorial/media/readiness', {
        credentials: 'same-origin', cache: 'no-store'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        status.textContent = response.status === 401
          ? 'Entre novamente na plataforma para verificar o serviço de imagens.'
          : 'Não foi possível verificar o serviço de imagens. Tente novamente mais tarde.';
        return;
      }
      const checks = data.checks || {};
      const ready = data.ready === true && checks.authenticated === true &&
        checks.mediaSchema === true && checks.r2Configuration === true &&
        checks.imageDecoder === true && checks.uploadEndpoint === true &&
        checks.durablePublicUrl === true;
      mediaServiceReady = ready;
      const names = {
        migration_024_not_applied: 'migration de mídia ainda não aplicada',
        migration_029_not_applied: 'migration de confirmação da posição da imagem ainda não aplicada',
        r2_not_configured: 'armazenamento durável e domínio HTTPS ainda não configurados',
        image_decoder_not_installed: 'decodificador real de imagens ainda não instalado',
        upload_endpoint_not_implemented: 'endpoint seguro de upload ainda não implementado'
      };
      const blockers = (data.blockers || []).map(item => names[item] || 'requisito pendente');
      status.textContent = ready
        ? 'Serviço de imagens pronto. Cada posição continuará com upload e metadados independentes.'
        : 'Uploads continuam bloqueados com segurança. Pendências: ' + (blockers.join('; ') || 'verificação incompleta') + '.';
      uploadControls.forEach(id => { if ($(id)) $(id).disabled = !ready; });
      for (const [fileId, statusId, buttonId] of [
        ['heroImageFile', 'heroImageFileStatus', 'uploadHeroImage'],
        ['inlineImageFile', 'inlineImageFileStatus', 'uploadInlineImage']
      ]) {
        const file = $(fileId)?.files?.[0];
        if ($(statusId) && !ready) $(statusId).textContent = 'Upload bloqueado: o serviço ainda não passou por todas as verificações.';
        if (file && ready && $(statusId)) $(statusId).textContent = file.name + ' selecionado. O envio ainda depende da confirmação do formulário.';
        if ($(buttonId)) $(buttonId).disabled = !ready || !file;
      }
      updateMediaUploadButtons();
    } catch {
      mediaServiceReady = false;
      updateMediaUploadButtons();
      status.textContent = 'Falha ao consultar o serviço. Os campos permanecem bloqueados.';
    }
  }
  for (const [fileId, altId, statusId, buttonId] of [
    ['heroImageFile', 'heroImageAlt', 'heroImageFileStatus', 'uploadHeroImage'],
    ['inlineImageFile', 'inlineImageAlt', 'inlineImageFileStatus', 'uploadInlineImage']
  ]) {
    $(fileId)?.addEventListener('change', () => {
      const file = $(fileId).files?.[0];
      if (!file) {
        $(statusId).textContent = 'Nenhum arquivo selecionado.';
        $(buttonId).disabled = true;
        return;
      }
      const allowed = ['image/jpeg', 'image/png', 'image/webp'];
      if (!allowed.includes(file.type) || file.size <= 0 || file.size > 10 * 1024 * 1024) {
        $(statusId).textContent = 'Arquivo não aceito na seleção: use JPG, PNG ou WebP de até 10 MB.';
        $(fileId).value = '';
        $(buttonId).disabled = true;
        return;
      }
      $(statusId).textContent = file.name + ' selecionado (' + Math.ceil(file.size / 1024) + ' KB). A validação definitiva ocorre no servidor.';
      updateMediaUploadButtons();
    });
  }
  $('heroImageAlt')?.addEventListener('input', updateMediaUploadButtons);
  $('inlineImageAlt')?.addEventListener('input', updateMediaUploadButtons);
  $('inlineImageSlotConfirmed')?.addEventListener('change', updateMediaUploadButtons);
  $('blogSelect')?.addEventListener('change', updateMediaUploadButtons);
  $('uploadHeroImage')?.addEventListener('click', () => uploadEditorialMedia('hero'));
  $('uploadInlineImage')?.addEventListener('click', () => uploadEditorialMedia('inline'));
  $('refreshMediaReadiness')?.addEventListener('click', refreshEditorialMediaReadiness);
  refreshEditorialMediaReadiness();

  loadBlogs();
})();
