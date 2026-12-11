(() => {
  const type = document.body.dataset.catalogType;
  const $ = id => document.getElementById(id);
  const pageSize = 50;
  let offset = 0;
  let blogs = [];
  let selectedBlogId = null;
  let forceGa4Refresh = false;
  const bloggerViewsCache = new Map();
  const bloggerViewsRequests = new Map();
  const BLOGGER_VIEWS_CACHE_MS = 5 * 60 * 1000;

  function message(text, error = false) {
    $('message').textContent = text;
    $('message').style.background = error ? '#fef3f2' : '#eff8ff';
    $('message').style.color = error ? '#b42318' : '#175cd3';
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
  }

  function csrfToken() {
    const match = document.cookie.match(/(?:^|; )csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function api(path, options = {}) {
    const response = await fetch('/api' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.headers || {}),
        ...(options.method && options.method !== 'GET' ? { 'x-csrf-token': csrfToken() } : {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Falha ao consultar o catálogo.');
    return data;
  }

  async function loadBlogs() {
    const data = await api('/blogs');
    blogs = Array.isArray(data.blogs) ? data.blogs : [];
    selectedBlogId = data.selectedBlogId ? String(data.selectedBlogId) : null;
    const select = $('blogSelect');
    select.replaceChildren();
    const activeBlog = blogs.find(blog => String(blog.id) === selectedBlogId);
    if (activeBlog) {
      const option = document.createElement('option');
      option.value = activeBlog.id;
      option.textContent = (activeBlog.name || activeBlog.url || 'Blog ' + activeBlog.id) + ' · ativo';
      select.appendChild(option);
      select.value = String(activeBlog.id);
    }
    if (!blogs.length) {
      message('Nenhum blog conectado foi encontrado. Conecte sua conta Google e tente novamente.', true);
      return;
    }
    if (!activeBlog) {
      $('blogSelect').disabled = true;
      $('syncCatalog').disabled = true;
      $('refresh').disabled = true;
      $('searchButton').disabled = true;
      $('items').replaceChildren();
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent = 'Nenhum blog ativo. Vá para Visão geral, selecione um único blog e depois volte a esta aba.';
      row.appendChild(cell);
      $('items').appendChild(row);
      $('count').textContent = 'Aguardando seleção de um blog';
      $('message').textContent = 'Para economizar recursos, Artigos e Páginas carregam somente o blog ativo.';
      const views = $('bloggerViews');
      if (views) views.innerHTML = '<h2>Visualizações gerais do blog</h2><p class="muted">Selecione um blog na Visão geral para consultar os dados.</p>';
      return;
    }
    $('blogSelect').disabled = true;
    await loadItems();
    await restoreLatestAudit();
  }

  async function restoreLatestAudit() {
    const status = $('auditStatus');
    const summary = $('auditSummary');
    if (!status || !summary || !selectedBlogId) return;
    try {
      const data = await api('/audit/latest?blogId=' + encodeURIComponent(selectedBlogId));
      if (!data.found || !data.report) return;
      const report = data.report;
      summary.replaceChildren();
      const heading = document.createElement('h3');
      heading.textContent = report.blog.name + ' — último relatório salvo';
      const stats = document.createElement('p');
      stats.textContent = report.checked + ' conteúdos verificados · ' +
        report.articles + ' artigos · ' + report.pages + ' páginas · ' +
        report.issueCount + ' alertas.';
      const generated = document.createElement('p');
      generated.className = 'muted';
      generated.textContent = 'Relatório de ' + formatDate(report.generatedAt) +
        '. Pressione “Executar auditoria profissional” para abrir os detalhes; se o conteúdo não mudou, o relatório será reutilizado sem nova análise.';
      summary.append(heading, stats, generated);
      status.textContent = 'Relatório anterior recuperado para o blog ativo. Nenhum conteúdo foi alterado.';
    } catch (error) {
      status.textContent = 'Não foi possível recuperar o último relatório: ' + error.message;
    }
  }

  function renderBloggerPageviews(data, error = null) {
    const panel = $('bloggerViews');
    if (!panel) return;
    panel.replaceChildren();

    const heading = document.createElement('h2');
    heading.textContent = 'Visualizações gerais do blog';
    panel.appendChild(heading);

    const status = document.createElement('p');
    status.className = 'muted';
    if (error) {
      const messages = {
        blogger_pageviews_scope_required: 'A conexão Google ainda não registra a permissão Blogger necessária. A conexão atual foi preservada; será preciso reautorizar somente se esse erro persistir.',
        blogger_pageviews_forbidden: 'O Google recusou a consulta. Confira se a conta conectada tem acesso a este blog.',
        blogger_authorization_expired: 'A autorização Google expirou ou foi revogada. Reconecte a conta Google e tente novamente.',
        blogger_rate_limited: 'O Blogger limitou temporariamente as consultas. Aguarde alguns minutos e atualize a lista.',
        blogger_blog_id_missing: 'Este blog não possui um identificador Blogger válido associado no catálogo.'
      };
      status.textContent = messages[error.message] ||
        'Não foi possível carregar as estatísticas nativas do Blogger: ' + error.message;
      panel.appendChild(status);
      return;
    }

    const counts = data.counts || {};
    const grid = document.createElement('div');
    grid.className = 'native-views-grid';
    for (const [key, label] of [
      ['sevenDays', 'Últimos 7 dias'],
      ['thirtyDays', 'Últimos 30 dias'],
      ['allTime', 'Total histórico']
    ]) {
      const card = document.createElement('div');
      card.className = 'native-views-metric';
      const value = document.createElement('strong');
      const count = counts[key];
      value.textContent = count === null || count === undefined
        ? '—'
        : Number(count).toLocaleString('pt-BR');
      const caption = document.createElement('span');
      caption.textContent = label;
      card.append(value, caption);
      grid.appendChild(card);
    }
    status.textContent = 'Fonte: Blogger API oficial · Blog inteiro · Atualizado em ' + formatDate(data.fetchedAt) +
      '. Esses totais não representam visualizações individuais de cada artigo ou página.';
    panel.append(grid, status);
  }

  async function loadBloggerPageviews(blogId, { force = false } = {}) {
    const cached = bloggerViewsCache.get(blogId);
    if (!force && cached && Date.now() - cached.savedAt < BLOGGER_VIEWS_CACHE_MS) {
      renderBloggerPageviews(cached.data);
      return;
    }
    const panel = $('bloggerViews');
    if (panel) {
      panel.replaceChildren();
      const heading = document.createElement('h2');
      heading.textContent = 'Visualizações gerais do blog';
      const status = document.createElement('p');
      status.className = 'muted';
      status.textContent = 'Consultando estatísticas do Blogger…';
      panel.append(heading, status);
    }
    try {
      let request = bloggerViewsRequests.get(blogId);
      if (!request) {
        request = api('/integrations/blogger/pageviews?blogId=' + encodeURIComponent(blogId));
        bloggerViewsRequests.set(blogId, request);
      }
      const data = await request;
      bloggerViewsCache.set(blogId, { data, savedAt: Date.now() });
      if ($('blogSelect').value === blogId) renderBloggerPageviews(data);
    } catch (error) {
      if ($('blogSelect').value === blogId) renderBloggerPageviews(null, error);
    } finally {
      if (bloggerViewsRequests.get(blogId)) bloggerViewsRequests.delete(blogId);
    }
  }

  async function loadItems() {
    const blogId = selectedBlogId;
    if (!blogId) return;
    void loadBloggerPageviews(blogId);
    $('items').replaceChildren();
    const loading = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = 'Consultando catálogo…';
    loading.appendChild(cell);
    $('items').appendChild(loading);
    $('refresh').disabled = $('searchButton').disabled = true;
    try {
      const params = new URLSearchParams({
        blogId,
        type,
        q: $('search').value.trim(),
        limit: String(pageSize),
        offset: String(offset),
        ...(forceGa4Refresh ? { refreshGa4: '1' } : {})
      });
      forceGa4Refresh = false;
      const result = await api('/catalog?' + params.toString());
      $('items').replaceChildren();
      if (!result.items.length) {
        const row = document.createElement('tr');
        const empty = document.createElement('td');
        empty.colSpan = 4;
        empty.textContent = 'Nenhum resultado encontrado para este blog.';
        row.appendChild(empty);
        $('items').appendChild(row);
      } else {
        for (const item of result.items) {
          const row = document.createElement('tr');
          const titleCell = document.createElement('td');
          const titleWrap = document.createElement('div');
          titleWrap.className = 'item-title';
          if (item.hero_image_url) {
            const thumbnail = document.createElement('img');
            thumbnail.className = 'item-hero-thumbnail';
            thumbnail.src = item.hero_image_url;
            thumbnail.alt = '';
            thumbnail.loading = 'lazy';
            thumbnail.decoding = 'async';
            thumbnail.addEventListener('error', () => thumbnail.remove(), { once: true });
            titleWrap.appendChild(thumbnail);
          } else {
            const placeholder = document.createElement('span');
            placeholder.className = 'item-hero-placeholder';
            placeholder.setAttribute('aria-hidden', 'true');
            titleWrap.appendChild(placeholder);
          }
          if (item.url) {
            const link = document.createElement('a');
            link.href = item.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = item.title || 'Sem título';
            titleWrap.appendChild(link);
          } else {
            const title = document.createElement('span');
            title.textContent = item.title || 'Sem título';
            titleWrap.appendChild(title);
          }
          titleCell.appendChild(titleWrap);
          const viewsCell = document.createElement('td');
          const views = item.ga4_page_views;
          if (views !== null && views !== undefined && Number.isSafeInteger(Number(views))) {
            viewsCell.textContent = Number(views).toLocaleString('pt-BR');
            viewsCell.title = 'Visualizações nos últimos 28 dias, conforme Google Analytics 4';
          } else {
            viewsCell.textContent = '—';
            viewsCell.title = 'Sem dados GA4 disponíveis para este conteúdo';
          }
          const totalViewsCell = document.createElement('td');
          const totalViews = item.ga4_page_views_all_time;
          if (totalViews !== null && totalViews !== undefined && Number.isSafeInteger(Number(totalViews))) {
            totalViewsCell.textContent = Number(totalViews).toLocaleString('pt-BR');
            totalViewsCell.title = 'Visualizações totais desde o início da coleta disponível na propriedade GA4';
          } else {
            totalViewsCell.textContent = '—';
            totalViewsCell.title = 'Total histórico indisponível para esta URL';
          }
          const dateCell = document.createElement('td');
          dateCell.textContent = formatDate(item.updated_at);
          const statusCell = document.createElement('td');
          const badge = document.createElement('span');
          badge.className = 'badge' + (item.availability_status === 'missing' ? ' missing' : '');
          badge.textContent = item.availability_status === 'missing'
            ? 'Não encontrado na última sincronização'
            : item.ga4_url_available === false
              ? 'URL ausente no Blogger'
              : 'Disponível';
          if (item.ga4_url_available === false) {
            badge.title = 'O Blogger não forneceu uma URL para este registro; não é possível consultar visualizações individuais no GA4.';
          }
          statusCell.appendChild(badge);
          row.append(titleCell, viewsCell, totalViewsCell, dateCell, statusCell);
          $('items').appendChild(row);
        }
      }
      const urlCoverage = result.url_coverage || {};
      $('count').textContent = result.total + ' registro(s) · ' +
        Number(urlCoverage.with_url || 0) + ' com URL cadastrada · ' +
        Number(urlCoverage.without_url || 0) + ' sem URL cadastrada · mostrando ' +
        (result.total ? offset + 1 : 0) + '–' + (offset + result.items.length);
      $('previous').disabled = offset === 0;
      $('next').disabled = !result.hasMore;
      message('Blog: ' + (result.blog.name || 'Selecionado') + ' · Catálogo sincronizado.' + (result.ga4_views_available ? ' Visualizações GA4: últimos 28 dias + total histórico; consulta em ' + formatDate(result.ga4_views_fetched_at) + (result.ga4_views_stale ? ' (cache desatualizado).' : '.') : ' Visualizações GA4 ainda não disponíveis; confira a associação em Configurações.'));
    } catch (error) {
      message(error.message, true);
      $('items').replaceChildren();
    } finally {
      $('refresh').disabled = $('searchButton').disabled = false;
    }
  }


  async function syncSelectedCatalog() {
    const button = $('syncCatalog');
    const blogId = $('blogSelect').value;
    if (!blogId) {
      message('Selecione um blog antes de sincronizar.', true);
      return;
    }
    button.disabled = true;
    $('refresh').disabled = true;
    message('Sincronizando artigos e páginas diretamente do Blogger. Nenhum conteúdo publicado será alterado…');
    try {
      const result = await api('/blogs/' + encodeURIComponent(blogId) + '/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({})
      });
      const blog = (result.results || []).find(item => String(item.blog_id) === String(blogId)) || (result.results || [])[0];
      if (!blog || blog.status !== 'success') {
        throw new Error(blog?.error || 'A sincronização não foi concluída.');
      }
      message('Sincronização concluída. Atualizando a listagem e as métricas…');
      offset = 0;
      forceGa4Refresh = true;
      bloggerViewsCache.delete(blogId);
      await loadItems();
      const postsWithUrl = Number(blog.posts_with_url ?? blog.posts_seen);
      const postsWithoutUrl = Number(blog.posts_without_url ?? Math.max(0, Number(blog.posts_seen) - postsWithUrl));
      const statusSummary = Object.entries(blog.post_statuses || {})
        .map(([status, count]) => count + ' ' + status)
        .join(', ');
      message('Sincronização concluída: ' + blog.posts_seen + ' artigos (' +
        postsWithUrl + ' com URL; ' + postsWithoutUrl + ' sem URL) e ' +
        blog.pages_seen + ' páginas. ' +
        (statusSummary ? 'Status Blogger: ' + statusSummary + '. ' : '') +
        'Nenhum conteúdo publicado foi alterado.');
      if (type === 'pages' && blog.pages_seen === 0) {
        message('O Blogger retornou zero páginas para este blog. A listagem está atualizada; confirme se há páginas estáticas publicadas na conta Blogger.', true);
      }
    } catch (error) {
      message('Falha na sincronização: ' + error.message, true);
    } finally {
      button.disabled = false;
      $('refresh').disabled = false;
    }
  }

  async function runContentAudit() {
    const button = $('runContentAudit');
    const status = $('auditStatus');
    const summary = $('auditSummary');
    const results = $('auditResults');
    const blogId = $('blogSelect').value;
    if (!blogId) {
      status.textContent = 'Selecione um blog antes de executar a auditoria.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Analisando todos os artigos e páginas sincronizados. Aguarde…';
    summary.replaceChildren();
    results.replaceChildren();
    try {
      const report = await api('/audit/on-page', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ blogId })
      });
      const heading = document.createElement('h3');
      heading.textContent = report.blog.name + ' — resultado da auditoria';
      summary.appendChild(heading);
      const stats = document.createElement('p');
      stats.textContent = report.checked + ' conteúdos verificados: ' +
        report.articles + ' artigos e ' + report.pages + ' páginas. ' +
        report.issueCount + ' alertas para revisão.';
      summary.appendChild(stats);
      const generated = document.createElement('p');
      generated.className = 'muted';
      generated.textContent = 'Executada em ' + formatDate(report.generatedAt) +
        '. Diagnóstico somente de leitura; nenhuma publicação foi alterada.';
      summary.appendChild(generated);

      const filtered = report.results;
      if (!filtered.length) {
        const clean = document.createElement('p');
        clean.textContent = 'Nenhum alerta encontrado nos conteúdos sincronizados.';
        results.appendChild(clean);
      }
      for (const item of filtered) {
        const card = document.createElement('article');
        card.className = 'card';
        const title = document.createElement('h3');
        title.textContent = (item.contentType === 'page' ? 'Página: ' : 'Artigo: ') +
          (item.title || 'Sem título');
        card.appendChild(title);
        if (item.url) {
          const link = document.createElement('a');
          link.href = item.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Abrir conteúdo publicado';
          card.appendChild(link);
        }
        const detail = document.createElement('p');
        detail.className = 'muted';
        detail.textContent = item.wordCount + ' palavras · ' + item.issueCount + ' alerta(s)';
        card.appendChild(detail);
        const documentDetails = document.createElement('details');
        const documentSummary = document.createElement('summary');
        documentSummary.textContent = item.issueCount > 0
          ? 'Abrir diagnóstico e revisão assistida'
          : 'Sem alertas automáticos — abrir auditoria aprofundada';
        documentDetails.appendChild(documentSummary);
        const list = document.createElement('ul');
        for (const issue of item.issues) {
          const li = document.createElement('li');
          const strong = document.createElement('strong');
          strong.textContent = issue.priority + ' — ' + issue.diagnosis + '. ';
          li.appendChild(strong);
          li.appendChild(document.createTextNode(issue.recommendation));
          list.appendChild(li);
        }
        if (item.issueCount > 0) {
          const issueDetails = document.createElement('details');
          const issueSummary = document.createElement('summary');
          issueSummary.textContent = 'Examinar detalhes dos ' + item.issueCount + ' alertas';
          issueDetails.append(issueSummary, list);
          documentDetails.appendChild(issueDetails);
        } else {
          const clean = document.createElement('p');
          clean.className='muted';
          clean.textContent='A camada técnica automática não encontrou alertas neste documento. A auditoria aprofundada por IA ainda pode identificar pontos editoriais ou contextuais.';
          documentDetails.appendChild(clean);
        }
        const correctionPanel = document.createElement('section');
        correctionPanel.className = 'card';
        correctionPanel.style.marginTop = '12px';
        const correctionHeading = document.createElement('h4');
        correctionHeading.textContent = 'Revisão aprofundada e correção assistida';
        const correctionNote = document.createElement('p');
        correctionNote.className = 'muted';
        correctionNote.textContent = 'Primeiro, você pode pedir uma auditoria editorial aprofundada ao ChatGPT ou Claude. Depois salve o relatório aqui; ele será incluído no pedido de correção sem repetir a análise.';
        const engine = document.createElement('select');
        engine.setAttribute('aria-label','Corretor de IA');
        for (const [value,label] of [['chatgpt','ChatGPT'],['claude','Claude']]) {
          const option = document.createElement('option'); option.value=value; option.textContent=label; engine.appendChild(option);
        }
        const deepAuditButton = document.createElement('button');
        deepAuditButton.type='button'; deepAuditButton.textContent='Preparar auditoria aprofundada com IA';
        const aiAuditPrompt = document.createElement('textarea');
        aiAuditPrompt.rows=9; aiAuditPrompt.style.width='100%'; aiAuditPrompt.hidden=true;
        aiAuditPrompt.setAttribute('aria-label','Prompt de auditoria aprofundada');
        const copyAiAuditPrompt = document.createElement('button');
        copyAiAuditPrompt.type='button'; copyAiAuditPrompt.textContent='Copiar prompt de auditoria'; copyAiAuditPrompt.hidden=true;
        const openAiAuditAssistant = document.createElement('button');
        openAiAuditAssistant.type='button'; openAiAuditAssistant.textContent='Abrir ChatGPT ou Claude'; openAiAuditAssistant.hidden=true;
        const aiReviewLabel = document.createElement('label');
        aiReviewLabel.textContent='Cole aqui o relatório de auditoria recebido do assistente';
        aiReviewLabel.hidden=true;
        const aiReviewText = document.createElement('textarea');
        aiReviewText.rows=8; aiReviewText.style.width='100%'; aiReviewText.hidden=true;
        const saveAiReview = document.createElement('button');
        saveAiReview.type='button'; saveAiReview.textContent='Salvar relatório de auditoria IA'; saveAiReview.hidden=true;
        const prepare = document.createElement('button');
        prepare.type='button'; prepare.textContent='Preparar prompt para correção';
        const prompt = document.createElement('textarea');
        prompt.rows=8; prompt.style.width='100%'; prompt.hidden=true;
        prompt.setAttribute('aria-label','Prompt com diagnóstico e HTML original');
        const copyPrompt = document.createElement('button');
        copyPrompt.type='button'; copyPrompt.textContent='Copiar prompt'; copyPrompt.hidden=true;
        const openAssistant = document.createElement('button');
        openAssistant.type='button'; openAssistant.textContent='Abrir ferramenta escolhida'; openAssistant.hidden=true;
        const correctedLabel = document.createElement('label');
        correctedLabel.hidden=true;
        correctedLabel.textContent='Cole aqui o HTML corrigido recebido do assistente';
        const corrected = document.createElement('textarea');
        corrected.rows=10; corrected.style.width='100%'; corrected.hidden=true;
        const saveProposal = document.createElement('button');
        saveProposal.type='button'; saveProposal.textContent='Salvar como proposta com backup'; saveProposal.hidden=true;
        const correctionStatus = document.createElement('p');
        correctionStatus.className='muted'; correctionStatus.setAttribute('role','status');
        let sourceDocument=null;
        const documentType=item.contentType==='page'?'page':'article';
        const documentPath='/audit/document/'+encodeURIComponent(documentType)+'/'+encodeURIComponent(item.id);
        async function loadSourceDocument() {
          if (!sourceDocument) sourceDocument=await api(documentPath);
          return sourceDocument;
        }
        function assistantUrl() { return engine.value==='claude'?'https://claude.ai/new':'https://chatgpt.com/'; }
        deepAuditButton.addEventListener('click', async () => {
          deepAuditButton.disabled=true; correctionStatus.textContent='Carregando o documento para auditoria aprofundada…';
          try {
            const source=await loadSourceDocument();
            const findings=item.issues.map(issue=>'- '+issue.priority+' | '+issue.diagnosis+': '+issue.recommendation).join('\\n');
            aiAuditPrompt.value='Atue como auditor editorial e técnico sênior especializado em Blogger, SEO, acessibilidade e qualidade de conteúdo. Faça uma AUDITORIA, não reescreva o documento.\\n'+
              'Examine título, intenção de busca, clareza, completude, estrutura H1-H6, links internos/externos, imagens e alt, acessibilidade, HTML, CSS/JavaScript embutidos, scripts incompletos, JSON-LD/Schema e possíveis riscos de canibalização ou repetição. Separe fatos verificáveis de hipóteses. Não invente dados, fontes, links ou schema.\\n'+
              'Blog: '+source.blog+'\\nTipo: '+source.contentType+'\\nTítulo: '+source.title+'\\nURL: '+source.url+'\\n\\nSINAIS JÁ DETECTADOS PELA PLATAFORMA:\\n'+findings+
              '\\n\\nRetorne um relatório organizado por prioridade (crítica, alta, média, baixa), com evidência, trecho/elemento afetado, explicação e correção recomendada. Se não houver evidência suficiente, marque como hipótese. Não publique nem modifique o Blogger.\\n\\nHTML ORIGINAL:\\n'+source.html;
            aiAuditPrompt.hidden=false; copyAiAuditPrompt.hidden=false; openAiAuditAssistant.hidden=false;
            aiReviewLabel.hidden=false; aiReviewText.hidden=false; saveAiReview.hidden=false;
            correctionStatus.textContent='Prompt de auditoria pronto. Copie, abra o assistente escolhido, execute a auditoria e cole o relatório no campo abaixo para salvá-lo.';
          } catch(error) { correctionStatus.textContent='Não foi possível preparar a auditoria: '+error.message; }
          finally { deepAuditButton.disabled=false; }
        });
        copyAiAuditPrompt.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(aiAuditPrompt.value); correctionStatus.textContent='Prompt de auditoria copiado.'; }
          catch { aiAuditPrompt.focus(); aiAuditPrompt.select(); correctionStatus.textContent='Selecione e copie o prompt manualmente.'; }
        });
        openAiAuditAssistant.addEventListener('click', () => window.open(assistantUrl(),'_blank','noopener'));
        saveAiReview.addEventListener('click', async () => {
          if (!aiReviewText.value.trim()) { correctionStatus.textContent='Cole o relatório da IA antes de salvar.'; return; }
          saveAiReview.disabled=true;
          try {
            const source=await loadSourceDocument();
            const saved=await api('/audit/ai-review',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
              contentType:documentType,documentId:String(item.id),provider:engine.value,contentHash:source.contentHash,reviewText:aiReviewText.value
            })});
            correctionStatus.textContent='Relatório de '+(engine.value==='claude'?'Claude':'ChatGPT')+' salvo para esta versão do documento. Ele será reutilizado no pedido de correção.';
          } catch(error) { correctionStatus.textContent='Não foi possível salvar o relatório: '+error.message; }
          finally { saveAiReview.disabled=false; }
        });
        prepare.addEventListener('click', async () => {
          prepare.disabled=true; correctionStatus.textContent='Carregando diagnóstico, relatório salvo e HTML original…';
          try {
            const source=await loadSourceDocument();
            const aiSaved=await api('/audit/ai-review/'+encodeURIComponent(documentType)+'/'+encodeURIComponent(item.id));
            const aiReview=aiSaved.found&&aiSaved.review?aiSaved.review.reviewText:'Nenhum relatório aprofundado de IA foi salvo para esta versão. Use primeiro a auditoria aprofundada se desejar.';
            const findings=item.issues.map(issue=>'- '+issue.priority+' | '+issue.diagnosis+': '+issue.recommendation).join('\\n');
            prompt.value='Você é um especialista sênior em SEO técnico, acessibilidade, HTML e edição editorial para Blogger.\\n'+
              'Corrija somente os problemas diagnosticados abaixo no documento. Preserve integralmente o conteúdo, fatos, links úteis, identidade visual, layout, CSS e JavaScript que não precisem de correção. Não invente fontes, dados, schema ou afirmações. Não remova seções sem justificativa.\\n'+
              'Blog: '+source.blog+'\\nTipo: '+source.contentType+'\\nTítulo: '+source.title+'\\nURL: '+source.url+'\\n\\nDIAGNÓSTICO TÉCNICO:\\n'+findings+
              '\\n\\nRELATÓRIO APROFUNDADO SALVO (se disponível):\\n'+aiReview+
              '\\n\\nRetorne exclusivamente o HTML completo corrigido, sem Markdown, explicações ou cercas de código. Corrija apenas problemas comprovados, preserve fatos, fontes, links e identidade visual. Não publique nem altere o Blogger.\\n\\nHTML ORIGINAL:\\n'+source.html;
            prompt.hidden=false; copyPrompt.hidden=false; openAssistant.hidden=false; corrected.hidden=false;
            correctedLabel.hidden=false; saveProposal.hidden=false;
            openAssistant.onclick=()=>window.open(assistantUrl(),'_blank','noopener');
            correctionStatus.textContent='Prompt preparado. Copie-o, abra o assistente, peça a correção e cole o HTML completo no campo abaixo.';
          } catch(error) { correctionStatus.textContent='Não foi possível preparar a correção: '+error.message; }
          finally { prepare.disabled=false; }
        });
        copyPrompt.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(prompt.value); correctionStatus.textContent='Prompt copiado.'; }
          catch { prompt.focus(); prompt.select(); correctionStatus.textContent='Selecione e copie o texto do prompt manualmente.'; }
        });
        saveProposal.addEventListener('click', async () => {
          if (!corrected.value.trim()) { correctionStatus.textContent='Cole o HTML corrigido antes de salvar.'; return; }
          saveProposal.disabled=true;
          try {
            const endpoint=item.contentType==='page'?'/pages/'+encodeURIComponent(item.id)+'/proposals':'/posts/'+encodeURIComponent(item.id)+'/proposals';
            const saved=await api(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({html:corrected.value})});
            correctionStatus.textContent='Proposta salva com backup. Nada foi publicado no Blogger. Revise a proposta na área de propostas antes de qualquer aprovação.';
          } catch(error) { correctionStatus.textContent='Não foi possível salvar a proposta: '+error.message; }
          finally { saveProposal.disabled=false; }
        });
        correctionPanel.append(correctionHeading,correctionNote,engine,deepAuditButton,aiAuditPrompt,copyAiAuditPrompt,openAiAuditAssistant,aiReviewLabel,aiReviewText,saveAiReview,prepare,prompt,copyPrompt,openAssistant,correctedLabel,corrected,saveProposal,correctionStatus);
        documentDetails.appendChild(correctionPanel);
        card.appendChild(documentDetails);
        results.appendChild(card);
      }
      status.textContent = 'Auditoria concluída. Foram verificados ' + report.checked +
        ' conteúdos; revise os alertas abaixo. Nenhuma alteração foi feita no Blogger.';
    } catch (error) {
      status.textContent = 'Não foi possível executar a auditoria: ' + error.message;
    } finally {
      button.disabled = false;
    }
  }

  const runContentAuditButton = $('runContentAudit');
  if (runContentAuditButton) {
    runContentAuditButton.addEventListener('click', runContentAudit);
  }

  $('blogSelect').addEventListener('change', () => { offset = 0; loadItems(); });
  $('searchButton').addEventListener('click', () => { offset = 0; loadItems(); });
  $('search').addEventListener('keydown', event => {
    if (event.key === 'Enter') { offset = 0; loadItems(); }
  });
  $('refresh').addEventListener('click', () => { offset = 0; forceGa4Refresh = true; bloggerViewsCache.delete($('blogSelect').value); loadItems(); });
  const syncCatalogButton = $('syncCatalog');
  if (syncCatalogButton) syncCatalogButton.addEventListener('click', syncSelectedCatalog);
  $('previous').addEventListener('click', () => { offset = Math.max(0, offset - pageSize); loadItems(); });
  $('next').addEventListener('click', () => { offset += pageSize; loadItems(); });

  loadBlogs().catch(error => message(error.message, true));
})();
