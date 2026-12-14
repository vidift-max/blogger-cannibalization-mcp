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
    const status=$('auditStatus');
    if(!status||!selectedBlogId)return;
    try {
      const data=await api('/audit/latest?blogId='+encodeURIComponent(selectedBlogId)+'&contentType='+(type==='pages'?'page':'article'));
      if(!data.found||!data.report)return;
      status.textContent='Existe um relatório salvo para este blog. Abra a página própria para consultar os alertas e recomendações.';
      const link=document.createElement('a');
      link.href='/professional-audit.html?blogId='+encodeURIComponent(selectedBlogId);
      link.textContent='Abrir último relatório profissional';
      link.style.display='inline-block';link.style.marginTop='8px';status.appendChild(link);
    } catch(error) { status.textContent='Não foi possível recuperar o último relatório: '+error.message; }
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
      const issueStatesRequest=api('/blogs/'+encodeURIComponent(blogId)+'/issues').then(data=>({data})).catch(error=>({error}));
      const result = await api('/catalog?' + params.toString());
      const issueStatesResult=await issueStatesRequest;
      const issueStates=issueStatesResult.data?.issues||[];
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
          const documentType=type==='pages'?'page':'article';
          const documentIssues=issueStates.filter(issue=>issue.document_type===documentType&&String(issue.document_id)===String(item.id));
          const pendingIssue=documentIssues.find(issue=>issue.state==='pending');
          const verifiedIssue=pendingIssue?null:documentIssues.find(issue=>issue.state==='resolved'&&Boolean(issue.verified_at));
          const visibleIssue=pendingIssue||verifiedIssue;
          if(visibleIssue&&window.BloggerIssueVisuals){
            const resolved=Boolean(verifiedIssue);
            const correctionUrl=documentType==='page'
              ?'/page-corrections.html?blogId='+encodeURIComponent(blogId)+'&pageId='+encodeURIComponent(item.id)+'#loadPage'
              :'/professional-audit.html?blogId='+encodeURIComponent(blogId)+'&contentType=article&postId='+encodeURIComponent(item.id)+'&postUrl='+encodeURIComponent(item.url||'')+'#correction-tools-article-'+encodeURIComponent(item.id);
            window.BloggerIssueVisuals.mark(titleWrap,{
              id:'catalog-issue:'+documentType+':'+item.id,
              state:resolved?'resolved':'pending',
              label:resolved?'Problema corrigido e verificado':'Problema editorial pendente',
              title:visibleIssue.title||visibleIssue.issue_code||'Alerta editorial',
              reason:resolved?'A auditoria posterior registrou este problema como resolvido.':'Este documento possui alerta editorial pendente. Abra os detalhes para revisar a evidência.',
              action:resolved?'Nenhuma ação pendente para este alerta.':'Revise a evidência e prepare uma proposta antes de autorizar qualquer alteração.',
              url:item.url,
              correctionUrl,
              correctionLabel:'Abrir correção deste documento'
            });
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
      message('Blog: ' + (result.blog.name || 'Selecionado') + ' · Catálogo sincronizado.' + (result.ga4_views_available ? ' Visualizações GA4: últimos 28 dias + total histórico; consulta em ' + formatDate(result.ga4_views_fetched_at) + (result.ga4_views_stale ? ' (cache desatualizado).' : '.') : ' Visualizações GA4 ainda não disponíveis; confira a associação em Configurações.') + (issueStatesResult.error ? ' Alertas editoriais indisponíveis nesta atualização: '+issueStatesResult.error.message+'.' : issueStatesResult.data?.truncated ? ' Histórico de alertas limitado aos 5.000 registros mais recentes.' : ''));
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
    const blogId = $('blogSelect').value;
    if (!blogId) { status.textContent = 'Selecione um blog antes de executar a auditoria.'; return; }
    button.disabled = true;
    status.textContent = type==='pages' ? 'Examinando as páginas estáticas conforme sua função: institucionais, contato, políticas, termos e páginas informativas…' : 'Examinando os artigos: estrutura editorial, SEO, conteúdo e oportunidades de melhoria…';
    try {
      const sync=await api('/blogs/'+encodeURIComponent(blogId)+'/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
      const syncedBlog=(sync.results||[]).find(item=>String(item.blog_id)===String(blogId))||(sync.results||[])[0];
      if(!syncedBlog||syncedBlog.status!=='success')throw new Error(syncedBlog?.error||'Não foi possível atualizar o conteúdo publicado no Blogger. A auditoria foi interrompida para evitar resultados desatualizados.');
      status.textContent='Catálogo atualizado diretamente do Blogger. Executando a auditoria…';
      await api('/audit/on-page', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({blogId,contentType:type==='pages'?'page':'article'}) });
      status.textContent = 'Auditoria concluída. Abrindo o relatório específico…';
      window.location.assign('/professional-audit.html?blogId='+encodeURIComponent(blogId)+'&contentType='+(type==='pages'?'page':'article'));
    } catch(error) { status.textContent = 'Não foi possível executar a auditoria: '+error.message; button.disabled=false; }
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
