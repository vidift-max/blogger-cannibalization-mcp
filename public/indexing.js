(() => {
  const status = document.getElementById('connectionStatus');
  const authorize = document.getElementById('authorizeButton');
  const blogSelect = document.getElementById('blogSelect');
  const inspectButton = document.getElementById('inspectButton');
  const redirectDiagnosticsButton = document.getElementById('redirectDiagnosticsButton');
  const redirectDiagnosticsResults = document.getElementById('redirectDiagnosticsResults');
  const syncCatalogButton = document.getElementById('syncCatalogButton');
  const onPageAuditButton = document.getElementById('onPageAuditButton');
  const sitemapButton = document.getElementById('sitemapButton');
  const authorizeSitemapButton = document.getElementById('authorizeSitemapButton');
  const actionStatus = document.getElementById('actionStatus');
  const auditSummary = document.getElementById('auditSummary');
  const body = document.getElementById('resultsBody');

  function csrfToken() {
    const item = document.cookie.split('; ').find(value => value.startsWith('csrf='));
    return item ? decodeURIComponent(item.slice(5)) : '';
  }
  async function jsonFetch(url, options={}) {
    const response = await fetch(url, { credentials:'same-origin', cache:'no-store', ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const raw = String(data.error || '');
      if (raw.includes('search_console_inspections') || raw.includes('search_console_redirect_diagnostics') || raw.includes('does not exist')) throw new Error('search_console_schema_migration_pending');
      if (raw.includes('SERVICE_DISABLED') || raw.includes('has not been used in project')) throw new Error('search_console_api_disabled');
      throw new Error(data.error || 'Falha na comunicação com o servidor.');
    }
    return data;
  }
  function displayError(error) {
    const map = {
      search_console_scope_required:'Autorize o Search Console pelo botão acima.',
      search_console_property_missing:'Este domínio ainda não está cadastrado como propriedade no Search Console da conta conectada.',
      search_console_api_disabled:'A API Google Search Console ainda não está habilitada no projeto Google do aplicativo.',
      search_console_schema_migration_pending:'A atualização estrutural necessária no banco Neon ainda não foi aplicada. Abra Configurações e aplique as migrações pendentes antes de continuar.',
      no_published_urls_for_blog:'Não foram encontradas URLs publicadas no catálogo sincronizado deste blog.',
      blogger_catalog_sync_failed:'A sincronização deste blog falhou. Consulte o status da sincronização e tente novamente.'
    };
    actionStatus.textContent = map[error.message] || error.message;
    actionStatus.className = 'muted warn';
    if (error.message === 'search_console_write_scope_required' && authorizeSitemapButton) authorizeSitemapButton.hidden = false;
  }
  async function loadStatus() {
    try {
      const data = await jsonFetch('/api/integrations/search-console/status');
      status.textContent = data.connected
        ? 'Search Console autorizado. A conexão Blogger e o Google Analytics foram preservados.'
        : 'Falta autorizar a leitura do Search Console.';
      status.className = data.connected ? 'muted good' : 'muted warn';
      authorize.hidden = data.connected;
      if (authorizeSitemapButton) authorizeSitemapButton.hidden = !data.connected || data.canSubmitSitemap;
    } catch (error) { displayError(error); }
  }
  async function loadBlogs() {
    const data = await jsonFetch('/api/integrations/search-console/blogs');
    const pilots = data.blogs.filter(blog => {
      try {
        const host = new URL(blog.url).hostname.replace(/^www\./,'').toLowerCase();
        return ['statesidemoney.com','smarttravelfinance.com'].includes(host);
      } catch { return false; }
    });
    blogSelect.replaceChildren();
    for (const blog of pilots) {
      const option = document.createElement('option');
      option.value = blog.id;
      option.textContent = blog.name + ' — ' + blog.url;
      blogSelect.appendChild(option);
    }
    if (!pilots.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Os dois blogs-piloto ainda não estão sincronizados';
      blogSelect.appendChild(option);
    }
  }
  function contentType(url) {
    try { return new URL(url).pathname.toLowerCase().includes('/p/') ? 'Página' : 'Artigo'; }
    catch { return 'Conteúdo'; }
  }
  function diagnose(item) {
    const coverage = String(item.coverageState || item.coverage_state || '').toLowerCase();
    const indexing = String(item.indexingState || item.indexing_state || '').toLowerCase();
    const robots = String(item.robotsTxtState || item.robots_txt_state || '').toLowerCase();
    const fetch = String(item.pageFetchState || item.page_fetch_state || '').toLowerCase();
    const verdict = String(item.verdict || '').toLowerCase();
    const issueError = item.error || item.inspection_error || '';
    const googleCanonical = item.googleCanonical || item.google_canonical || '';
    const userCanonical = item.userCanonical || item.user_canonical || '';
    const redirectCheckedAt = Date.parse(item.redirect_checked_at || item.redirectCheckedAt || '');
    const inspectedAt = Date.parse(item.inspected_at || item.inspectedAt || '');
    const redirectCheckIsFresh = Number.isFinite(redirectCheckedAt) &&
      (!Number.isFinite(inspectedAt) || redirectCheckedAt >= inspectedAt);
    const liveRedirectClass = String(item.redirect_classification || item.redirectClassification || '').toLowerCase();
    const result = (label, priority, cause, action, mode='manual_review') => ({label,priority,cause,action,mode});
    if (issueError === 'invalid_catalog_url') return result('URL inválida no catálogo','CRÍTICA','O endereço armazenado no catálogo não é uma URL HTTP/HTTPS válida.','Revalidar a URL na sincronização Blogger e confirmar se o conteúdo ainda existe. Não publicar nem redirecionar automaticamente.');
    if (issueError === 'catalog_url_domain_mismatch') return result('URL de outro domínio','CRÍTICA','A URL do catálogo não pertence ao domínio deste blog.','Conferir a associação blog/artigo e executar nova sincronização do catálogo.');
    if (robots.includes('disallowed')) return result('Bloqueada por robots.txt','CRÍTICA','As regras robots.txt informadas pelo Google impedem o rastreamento.','Revisar as configurações de rastreadores e robots personalizados no Blogger antes de liberar qualquer caminho.');
    if ((fetch.includes('redirect_error') || coverage.includes('redirect')) &&
        redirectCheckIsFresh && ['no_redirect','https_normalization'].includes(liveRedirectClass)) {
      return result('Sinalização histórica do Google — sem redirecionamento atual','BAIXA',
        'O Search Console ainda conserva o estado de um rastreamento anterior, mas a verificação HTTP mais recente não encontrou um redirecionamento problemático.',
        'Não alterar a URL. Aguardar um novo rastreamento do Google e repetir a inspeção para atualizar o diagnóstico.','none');
    }
    if (fetch.includes('redirect_error') || coverage.includes('redirect')) return result('Erro de redirecionamento confirmado pelo Google','ALTA','O Search Console ainda informa redirecionamento e não existe verificação HTTP posterior que o descarte.','Comparar a data do último rastreamento do Google com a verificação HTTP atual. Se a URL já responder sem redirecionamento, aguardar novo rastreamento antes de alterar o Blogger.');
    if (fetch.includes('not_found') || fetch.includes('soft_404')) return result('Página não encontrada / soft 404','ALTA','O Google recebeu uma resposta de página inexistente ou conteúdo interpretado como inexistente.','Confirmar se a página foi removida, mudou de endereço ou está vazia. Só então preparar restauração ou redirecionamento com backup.');
    if (fetch.includes('server_error') || fetch.includes('access_denied')) return result('Falha de acesso','ALTA','O Google não conseguiu acessar a página por erro do servidor ou restrição de acesso.','Verificar disponibilidade pública, resposta HTTP e restrições de acesso; repetir a inspeção após corrigir a origem.');
    if (googleCanonical && userCanonical && googleCanonical !== userCanonical) return result('Canonical divergente','ALTA','O Google escolheu uma URL canônica diferente da declarada pela página.','Comparar as duas URLs, protocolo, host, barra final e conteúdo duplicado. Preparar correção do HTML somente após confirmar a URL principal.');
    if (coverage.includes('crawled') && coverage.includes('not indexed')) return result('Rastreada, não indexada','MÉDIA','O Google rastreou a página, mas decidiu não incluí-la no índice neste momento.','Avaliar conteúdo útil/original, duplicidade, intenção de busca, links internos e canonical. Não há comando de API que force a indexação.');
    if (coverage.includes('discovered') && coverage.includes('not indexed')) return result('Descoberta, não indexada','MÉDIA','O Google conhece a URL, mas ainda não confirmou o rastreamento.','Conferir sitemap e links internos relevantes; aguardar novo rastreamento e reinspecionar.');
    if (indexing.includes('indexed') && !indexing.includes('not_indexed')) return result('Indexada','OK','O Search Console informa que a URL está indexada.','Nenhuma correção de indexação necessária. Monitorar alterações futuras.','none');
    if (coverage.includes('submitted and indexed') || coverage === 'indexed') return result('Indexada','OK','O Search Console informa que a URL está indexada.','Nenhuma correção de indexação necessária. Monitorar alterações futuras.','none');
    if (indexing.includes('unknown') || coverage.includes('unknown')) return result('Google não reconhece a URL','BAIXA','Não há informação suficiente para confirmar que o Google conhece a URL.','Confirmar publicação e URL, verificar presença no sitemap e criar links internos úteis. Repetir a inspeção depois.');
    if (indexing.includes('not_indexed') || verdict.includes('fail')) return result('Não indexada / requer análise','MÉDIA','O resultado indica que a URL não está indexada, mas não identifica sozinho a causa raiz.','Abrir os detalhes da inspeção, conferir cobertura, rastreamento, canonical e conteúdo antes de escolher uma correção.');
    if (issueError) return result('Falha na consulta','MÉDIA','A inspeção desta URL não foi concluída.','Verificar permissões, disponibilidade da API e limites de consulta; depois repetir somente as URLs que falharam.');
    return result('Sem diagnóstico conclusivo','BAIXA','O retorno não contém dados suficientes para atribuir uma causa.','Repetir a inspeção e conferir o relatório de cobertura no Search Console.');
  }
  function diagnosis(item) { return diagnose(item).label; }
  function renderRemediationPlan(rows) {
    const target = document.getElementById('remediationSummary');
    if (!target) return;
    target.replaceChildren();
    const groups = new Map();
    for (const item of rows) {
      const d = diagnose(item);
      if (d.mode === 'none') continue;
      const key = d.label;
      const group = groups.get(key) || {...d,count:0,urls:[]};
      group.count++;
      if (item.url && group.urls.length < 3) group.urls.push(item.url);
      groups.set(key,group);
    }
    if (!groups.size) {
      const p=document.createElement('p');p.className='muted';p.textContent='Nenhum problema de indexação foi identificado nos resultados carregados.';target.appendChild(p);return;
    }
    const totals=[...groups.values()].reduce((a,g)=>{a.total+=g.count;if(g.priority==='CRÍTICA')a.critical+=g.count;if(g.priority==='ALTA')a.high+=g.count;if(g.priority==='MÉDIA')a.medium+=g.count;if(g.priority==='BAIXA')a.low+=g.count;return a;},{total:0,critical:0,high:0,medium:0,low:0});
    const p=document.createElement('p');p.className='muted';p.textContent=totals.total+' URLs exigem análise: '+totals.critical+' críticas, '+totals.high+' altas e '+totals.medium+' médias e '+totals.low+' baixas. O sistema não aplica alterações no Blogger sem prévia e aprovação.';target.appendChild(p);
    for (const g of [...groups.values()].sort((a,b)=>['CRÍTICA','ALTA','MÉDIA','BAIXA'].indexOf(a.priority)-['CRÍTICA','ALTA','MÉDIA','BAIXA'].indexOf(b.priority))) {
      const card=document.createElement('article');card.className='remediation-item';
      const h=document.createElement('h3');h.textContent=g.priority+' · '+g.label+' ('+g.count+')';card.appendChild(h);
      const cause=document.createElement('p');cause.textContent='Causa provável: '+g.cause;card.appendChild(cause);
      const action=document.createElement('p');action.textContent='Próxima ação: '+g.action;card.appendChild(action);
      if(g.urls.length){const small=document.createElement('p');small.className='muted';small.textContent='Exemplos: '+g.urls.join(' · ');card.appendChild(small);}
      target.appendChild(card);
    }
  }
  function renderRows(rows) {
    body.replaceChildren();
    if (!rows.length) {
      const tr=document.createElement('tr'),td=document.createElement('td');
      td.colSpan=12;td.textContent='Nenhum resultado disponível.';tr.appendChild(td);body.appendChild(tr);renderRemediationPlan([]);return;
    }
    for (const item of rows) {
      const tr=document.createElement('tr');
      const url=item.url || '';
      const userCanonical=item.userCanonical || item.user_canonical || '';
      const googleCanonical=item.googleCanonical || item.google_canonical || '';
      const d=diagnose(item);
      const values=[
        item.contentType || item.content_type || contentType(url),
        url,
        d.label,
        d.priority,
        item.coverageState || item.coverage_state || item.indexingState || item.indexing_state || '—',
        [item.robotsTxtState || item.robots_txt_state,item.pageFetchState || item.page_fetch_state].filter(Boolean).join(' / ') || '—',
        userCanonical || '—',
        googleCanonical || '—',
        d.action,
        (item.lastCrawlTime || item.last_crawl_time) ? new Date(item.lastCrawlTime || item.last_crawl_time).toLocaleString('pt-BR') : '—',
        item.redirect_classification
          ? ({no_redirect:'Sem redirecionamento',https_normalization:'Normalização HTTP → HTTPS',redirect_to_homepage:'Redireciona para a homepage',redirect_chain:'Cadeia de redirecionamentos',redirect_loop:'Loop de redirecionamento',http_error:'Erro HTTP',network_error:'Falha de rede'}[item.redirect_classification] || item.redirect_classification) + ' · ' + (item.redirect_status_code || '—') + (item.redirect_checked_at ? ' · ' + new Date(item.redirect_checked_at).toLocaleString('pt-BR') : '')
          : 'Não verificado',
        (item.inspectedAt || item.inspected_at) ? new Date(item.inspectedAt || item.inspected_at).toLocaleString('pt-BR') : '—'
      ];
      values.forEach((value,index)=>{
        const td=document.createElement('td');
        if(index===1 && value){
          const a=document.createElement('a');a.href=value;a.target='_blank';a.rel='noopener noreferrer';a.textContent=value;td.appendChild(a);
        } else td.textContent=value;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    }
    renderRemediationPlan(rows);
  }
  async function loadSaved() {
    if (!blogSelect.value) return;
    const data=await jsonFetch('/api/integrations/search-console/inspections?blogId='+encodeURIComponent(blogSelect.value));
    renderRows(data.inspections);
    auditSummary.textContent='Resultados salvos: '+data.inspections.length+' URLs inspecionadas anteriormente. A nova auditoria percorrerá o inventário completo.';
  }
  authorize.addEventListener('click', async()=>{
    authorize.disabled=true;
    try{
      const data=await jsonFetch('/api/integrations/search-console/authorize',{method:'POST',headers:{'x-csrf-token':csrfToken()}});
      location.href=data.authorizationUrl;
    }catch(error){displayError(error);authorize.disabled=false;}
  });
  function renderOnPageAuditReport(report, createdAt=null) {
    const summary=document.getElementById('onPageAuditSummary');
    const target=document.getElementById('onPageAuditResults');
    target.replaceChildren();
    if(!report){summary.textContent='A auditoria SEO do conteúdo ainda não foi executada para este blog.';return;}
    summary.textContent='Verificados '+report.checked+' conteúdos: '+report.articles+' artigos e '+report.pages+' páginas. Foram encontrados '+report.issueCount+' alertas de revisão. '+(createdAt?'Última análise: '+new Date(createdAt).toLocaleString('pt-BR')+'. ':'')+'Nenhuma alteração foi aplicada.';
    for(const item of report.results||[]){
      if(!item.issues?.length)continue;
      const card=document.createElement('article');card.className='remediation-item';
      const title=document.createElement('h3');title.textContent=(item.contentType==='page'?'Página · ':'Artigo · ')+(item.title||'Sem título');card.appendChild(title);
      if(item.url){const link=document.createElement('a');link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=item.url;card.appendChild(link);}
      const count=document.createElement('p');count.className='muted';count.textContent=item.wordCount+' palavras · '+item.issueCount+' alertas';card.appendChild(count);
      for(const issue of item.issues){
        const p=document.createElement('p');p.textContent=issue.priority+' · '+issue.diagnosis+': '+issue.recommendation;card.appendChild(p);
      }
      target.appendChild(card);
    }
    if(!report.issueCount)target.textContent='Nenhum alerta foi encontrado pelas verificações locais desta etapa.';
  }
  async function loadLatestOnPageAudit() {
    if(!blogSelect.value)return;
    const data=await jsonFetch('/api/integrations/search-console/on-page-audit/latest?blogId='+encodeURIComponent(blogSelect.value));
    renderOnPageAuditReport(data.run?.report || null,data.run?.created_at || null);
  }
  if (onPageAuditButton) onPageAuditButton.addEventListener('click', async()=>{
    if(!blogSelect.value)return;
    onPageAuditButton.disabled=true;
    const summary=document.getElementById('onPageAuditSummary');
    summary.textContent='Analisando o conteúdo local de artigos e páginas deste blog…';
    try{
      const report=await jsonFetch('/api/integrations/search-console/on-page-audit',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value})
      });
      renderOnPageAuditReport(report,report.createdAt);
    }catch(error){summary.textContent=error.message;}
    finally{onPageAuditButton.disabled=false;}
  });
  if (syncCatalogButton) syncCatalogButton.addEventListener('click', async()=>{
    if(!blogSelect.value)return;
    if(!window.confirm('Atualizar o catálogo local deste blog lendo novamente seus artigos e páginas do Blogger? Isso não altera nenhuma publicação.'))return;
    syncCatalogButton.disabled=true;
    actionStatus.textContent='Atualizando o catálogo deste blog diretamente do Blogger…';
    actionStatus.className='muted';
    try{
      const data=await jsonFetch('/api/integrations/search-console/resync-blog',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value})
      });
      const result=data.result||{};
      const details=Array.isArray(result.results)?result.results[0]:result;
      const posts=details.posts_seen ?? result.posts_seen ?? 0;
      const pages=details.pages_seen ?? result.pages_seen ?? 0;
      actionStatus.textContent='Catálogo do blog atualizado. Artigos lidos: '+posts+' · páginas lidas: '+pages+'. Agora execute a auditoria novamente para verificar as URLs atualizadas.';
      actionStatus.className='muted good';
      auditSummary.textContent='Catálogo atualizado em modo somente leitura. Os resultados de inspeções anteriores permanecem salvos até a nova auditoria.';
    }catch(error){displayError(error);}
    finally{syncCatalogButton.disabled=false;}
  });
  inspectButton.addEventListener('click', async()=>{
    if(!blogSelect.value)return;
    inspectButton.disabled=true;
    sitemapButton.disabled=true;
    const selectedLimit=document.getElementById('urlLimit').value;
    const totalMode=selectedLimit==='all';
    // A chamada do Google é limitada a 50 URLs por lote; Total percorre todo o inventário em lotes de 50.
    const batchSize=totalMode?50:(Number(selectedLimit)||50);
    const progressKey='search-console-audit-progress:'+blogSelect.value;
    let savedProgress=null;
    try { savedProgress=JSON.parse(localStorage.getItem(progressKey)||'null'); } catch {}
    const resumableProgress=Boolean(savedProgress && savedProgress.offset>0 && savedProgress.offset<savedProgress.total &&
      Array.isArray(savedProgress.results) && savedProgress.results.length===savedProgress.offset);
    const resume=Boolean(resumableProgress &&
      window.confirm('Existe uma auditoria interrompida em '+savedProgress.offset+' de '+savedProgress.total+' URLs. Deseja continuar de onde parou?'));
    if(!resume) localStorage.removeItem(progressKey);
    let offset=resume?savedProgress.offset:0;
    let total=resume?savedProgress.total:0;
    let articles=resume?savedProgress.articles:0;
    let pages=resume?savedProgress.pages:0;
    let inspected=offset;
    let siteUrl=resume?(savedProgress.siteUrl||''):'';
    const allResults=resume && Array.isArray(savedProgress.results) ? savedProgress.results : [];
    try{
      if(resume) renderRows(allResults);
      while(true){
        actionStatus.textContent = offset === 0
          ? (totalMode ? 'Auditoria TOTAL: inventariando todos os artigos e páginas. O sistema consultará tudo em lotes automáticos de até 50 URLs…' : 'Inventariando artigos e páginas e iniciando o primeiro lote de até '+batchSize+' URLs. A consulta ao Google pode levar alguns instantes…')
          : 'Consultando lote seguinte: '+(offset+1)+' a '+Math.min(offset+batchSize,total)+' de '+total+' URLs…';
        actionStatus.className='muted';
        const data=await jsonFetch('/api/integrations/search-console/inspect',{
          method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
          body:JSON.stringify({blogId:blogSelect.value,maxUrls:batchSize,offset})
        });
        total=data.total||0;articles=data.articles||0;pages=data.pages||0;siteUrl=data.siteUrl||siteUrl;
        auditSummary.textContent='Inventário encontrado: '+articles+' artigos + '+pages+' páginas = '+total+' URLs. '+(totalMode?'Modo Total: percorrendo todo o inventário':'Consultando o inventário completo em lotes de até '+batchSize)+' URLs.';
        const batchInspectedAt = data.inspectedAt || new Date().toISOString();
        allResults.push(...(data.results||[]).map(item=>({...item,inspected_at:item.inspected_at||item.inspectedAt||batchInspectedAt})));
        inspected+=data.inspected||0;
        if(data.hasMore && data.nextOffset!==null) {
          localStorage.setItem(progressKey,JSON.stringify({offset:data.nextOffset,total,articles,pages,siteUrl,results:allResults}));
        }
        renderRows(allResults);
        auditSummary.textContent='Inventário: '+articles+' artigos + '+pages+' páginas = '+total+' URLs. '+(totalMode?'Modo Total · ':'')+'Progresso: '+inspected+' de '+total+'.';
        actionStatus.textContent='Lote concluído. '+inspected+' de '+total+' URLs processadas…';
        actionStatus.className='muted';
        if(!data.hasMore || data.nextOffset===null || !data.inspected) break;
        offset=data.nextOffset;
      }
      localStorage.removeItem(progressKey);
      const counts=allResults.reduce((acc,item)=>{const label=diagnosis(item);acc[label]=(acc[label]||0)+1;return acc;},{});
      const summary=Object.entries(counts).map(([label,count])=>label+': '+count).join(' · ');
      actionStatus.textContent='Auditoria integral concluída: '+inspected+' de '+total+' URLs consultadas em '+(siteUrl||'Search Console')+'.';
      actionStatus.className='muted good';
      auditSummary.textContent='Inventário: '+articles+' artigos + '+pages+' páginas. Diagnósticos: '+(summary||'sem resultados')+'.';
    }catch(error){
      renderRows(allResults);
      displayError(error);
      auditSummary.textContent='Auditoria interrompida após '+inspected+' de '+(total||'?')+' URLs. Os lotes concluídos foram salvos; ao iniciar novamente, a Central oferecerá a opção de continuar de onde parou.';
    }finally{
      inspectButton.disabled=false;
      sitemapButton.disabled=false;
    }
  });
  if (redirectDiagnosticsButton) redirectDiagnosticsButton.addEventListener('click', async () => {
    if (!blogSelect.value) return;
    redirectDiagnosticsButton.disabled = true;
    redirectDiagnosticsResults.replaceChildren();
    actionStatus.textContent = 'Verificando os redirecionamentos das URLs sinalizadas pelo Search Console…';
    actionStatus.className = 'muted';
    try {
      const data = await jsonFetch('/api/integrations/search-console/redirect-diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken() },
        body: JSON.stringify({ blogId: blogSelect.value })
      });
      const summary = document.createElement('p');
      summary.className = 'muted';
      summary.textContent = data.checked + ' URLs verificadas. ' + data.note;
      redirectDiagnosticsResults.appendChild(summary);
      const labels = {
        redirect_to_homepage: 'Redireciona para a página inicial — revisar com prioridade',
        https_normalization: 'Normalização HTTP → HTTPS — normalmente esperada',
        redirect_chain: 'Cadeia de redirecionamentos — revisar',
        redirect_loop: 'Loop de redirecionamento — corrigir',
        external_redirect_blocked: 'Destino fora do domínio — bloqueado por segurança',
        no_redirect: 'Sem redirecionamento',
        http_error: 'Resposta HTTP de erro',
        network_error: 'Falha de rede/tempo limite',
        too_many_redirects: 'Limite de redirecionamentos excedido',
        redirect_without_location: 'Resposta de redirecionamento sem destino',
        invalid_location: 'Destino de redirecionamento inválido',
        blocked_url: 'URL bloqueada por segurança',
        invalid_url: 'URL inválida'
      };
      for (const item of data.results || []) {
        const card = document.createElement('article');
        card.className = 'remediation-item';
        const heading = document.createElement('h3');
        heading.textContent = (labels[item.classification] || item.classification) + ' · ' + (item.statusCode || item.status || '—');
        card.appendChild(heading);
        let safeUrl = null;
        try {
          const parsed = new URL(item.url);
          if (['http:', 'https:'].includes(parsed.protocol)) safeUrl = parsed.href;
        } catch {}
        if (safeUrl) {
          const link = document.createElement('a');
          link.href = safeUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = item.url;
          card.appendChild(link);
        } else {
          const source = document.createElement('p');
          source.textContent = item.url || 'URL inválida';
          card.appendChild(source);
        }
        const detail = document.createElement('p');
        detail.textContent = 'Destino final: ' + (item.finalUrl || 'não determinado') + ' · Etapas: ' + (item.chain || []).length;
        card.appendChild(detail);
        for (const hop of item.chain || []) {
          const line = document.createElement('p');
          line.className = 'muted';
          line.textContent = hop.statusCode + ' · ' + hop.url + (hop.location ? ' → ' + hop.location : '');
          card.appendChild(line);
        }
        redirectDiagnosticsResults.appendChild(card);
      }
      if (!data.checked) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'Nenhuma URL com diagnóstico de redirecionamento foi encontrada nas inspeções salvas. Execute primeiro a inspeção do Search Console.';
        redirectDiagnosticsResults.appendChild(empty);
      }
      actionStatus.textContent = 'Diagnóstico de redirecionamentos concluído. Nenhuma publicação foi modificada.';
      actionStatus.className = 'muted good';
    } catch (error) {
      displayError(error);
    } finally {
      redirectDiagnosticsButton.disabled = false;
    }
  });
  if (authorizeSitemapButton) authorizeSitemapButton.addEventListener('click', async()=>{
    authorizeSitemapButton.disabled=true;
    try{
      const data=await jsonFetch('/api/integrations/search-console/authorize-sitemap',{method:'POST',headers:{'x-csrf-token':csrfToken()}});
      location.href=data.authorizationUrl;
    }catch(error){displayError(error);authorizeSitemapButton.disabled=false;}
  });
  sitemapButton.addEventListener('click', async()=>{
    if(!blogSelect.value)return;
    if(!window.confirm('Enviar o sitemap.xml deste blog ao Google Search Console? Isso não altera artigos ou páginas publicados.'))return;
    sitemapButton.disabled=true;actionStatus.textContent='Enviando sitemap ao Search Console…';
    try{
      const data=await jsonFetch('/api/integrations/search-console/sitemaps/submit',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value})
      });
      actionStatus.textContent='Sitemap enviado: '+data.sitemapUrl;
      actionStatus.className='muted good';
    }catch(error){displayError(error);}
    finally{sitemapButton.disabled=false;}
  });

  const recoveryStatus=document.getElementById('recoveryStatus');
  const recoveryReport=document.getElementById('recoveryReport');
  async function loadRecoverySettings(){
    if(!blogSelect.value)return;
    const data=await jsonFetch('/api/integrations/recovery/settings?blogId='+encodeURIComponent(blogSelect.value));
    document.getElementById('automaticRecoveryToggle').checked=Boolean(data.settings.automatic_recovery_enabled);
    document.getElementById('adsenseMonitoringToggle').checked=data.settings.adsense_monitoring_enabled!==false;
    document.getElementById('adsenseSafeModeToggle').checked=true;
    document.getElementById('recoveryInterval').value=String(data.settings.interval_hours||24);
    recoveryStatus.textContent=data.scheduler?.configured
      ? 'Monitoramento periódico ativo. Última execução: '+(data.settings.last_run_at||'ainda não executada')
      : 'Configurações salvas. O agendamento ainda não está habilitado. Quando ativado, gera relatórios somente leitura com dados já sincronizados; não força indexação nem executa inspeções novas no Google.';
    recoveryStatus.className=data.scheduler?.configured?'muted good':'muted warn';
    await loadLatestRecovery();
  }
  async function loadLatestRecovery(){
    if(!blogSelect.value)return;
    const data=await jsonFetch('/api/integrations/recovery/latest?blogId='+encodeURIComponent(blogSelect.value));
    recoveryReport.replaceChildren();
    if(!data.run){recoveryReport.textContent='Nenhum relatório de monitoramento foi gerado ainda.';return;}
    renderRecoveryReport(data.run.report);
  }
  function renderRecoveryReport(report){
    recoveryReport.replaceChildren();
    const summary=document.createElement('p');
    summary.textContent=(report.executionMode==='scheduled'?'Monitoramento automático':'Diagnóstico manual')+' · somente leitura · '+(report.content?.checked||0)+' conteúdos verificados · '+(report.indexing?.totalInspected||0)+' URLs com inspeções salvas no Search Console.';
    recoveryReport.appendChild(summary);
    if(report.adsenseReadiness?.essentialPages){
      const p=document.createElement('p');
      p.textContent='Páginas essenciais encontradas no catálogo: '+report.adsenseReadiness.essentialPages.filter(x=>x.present).length+'/'+report.adsenseReadiness.essentialPages.length+'. Esta verificação não representa aprovação do AdSense.';
      recoveryReport.appendChild(p);
    }
    for(const [label,value] of Object.entries(report.indexing||{})){
      const p=document.createElement('p');p.className='muted';p.textContent=label+': '+(value??'—');recoveryReport.appendChild(p);
    }
    if(report.seoIntelligence){
      const intelligence=report.seoIntelligence;
      const stats=intelligence.summary||{};
      const heading=document.createElement('h3');heading.textContent='Diagnóstico inteligente priorizado';recoveryReport.appendChild(heading);
      const overview=document.createElement('p');
      overview.textContent=(stats.pagesWithFindings||0)+' URLs com sinais · '+(stats.critical||0)+' críticas · '+(stats.high||0)+' altas · '+(stats.medium||0)+' médias · '+(stats.low||0)+' baixas · '+(stats.requiresFreshInspection||0)+' precisam de dados atualizados.';
      recoveryReport.appendChild(overview);
      for(const item of (intelligence.cases||[]).slice(0,10)){
        const card=document.createElement('article');card.className='remediation-item';
        const title=document.createElement('h4');title.textContent=item.priority+' · '+item.diagnosis+' · pontuação '+item.score+'/100';card.appendChild(title);
        const url=document.createElement('p');url.className='muted';url.textContent=item.url;card.appendChild(url);
        const reason=document.createElement('p');reason.textContent='Sinais: '+item.signals.map(signal=>signal.code.replace(/_/g,' ')).join(', ')+' · evidência: '+item.confidence+' · atualização: '+item.freshness;card.appendChild(reason);
        const next=document.createElement('p');next.textContent='Próximo passo recomendado: '+item.nextStep;card.appendChild(next);
        recoveryReport.appendChild(card);
      }
      const note=document.createElement('p');note.className='muted';note.textContent='A pontuação organiza prioridades e não representa uma previsão de ranking. Evidências antigas ou ausentes exigem nova inspeção antes de decidir.';recoveryReport.appendChild(note);
    }
    if(report.remediationPlan){
      const plan=report.remediationPlan;
      const p=document.createElement('p');p.textContent='Plano de recuperação: '+plan.summary.total+' ações identificadas · '+plan.summary.diagnosticOnly+' diagnósticos somente leitura · '+plan.summary.approvalRequired+' ações que exigem aprovação. Nenhuma alteração foi executada.';recoveryReport.appendChild(p);
      for(const item of (plan.actions||[]).slice(0,12)){
        const row=document.createElement('p');row.className='muted';
        row.textContent=item.priority+' · '+item.diagnosis+' · '+item.mode+' · '+item.url;
        recoveryReport.appendChild(row);
      }
    }
    const note=document.createElement('p');note.className='muted';note.textContent='Safe Mode ativo: nenhuma publicação, URL, redirecionamento ou configuração de anúncio foi alterada.';recoveryReport.appendChild(note);
  }
  document.getElementById('saveRecoverySettings').addEventListener('click',async()=>{
    if(!blogSelect.value)return;
    const button=document.getElementById('saveRecoverySettings');button.disabled=true;
    try{
      const data=await jsonFetch('/api/integrations/recovery/settings',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({
          blogId:blogSelect.value,
          automaticRecoveryEnabled:document.getElementById('automaticRecoveryToggle').checked,
          adsenseMonitoringEnabled:document.getElementById('adsenseMonitoringToggle').checked,
          intervalHours:Number(document.getElementById('recoveryInterval').value)
        })
      });
      recoveryStatus.textContent=data.scheduler?.configured
        ? 'Configurações salvas. Monitoramento periódico ativo; Safe Mode permanece permanentemente ativo.'
        : 'Configurações salvas. Safe Mode permanece ativo. O monitoramento automático só iniciará depois que o executor e os segredos forem configurados no Render e no GitHub.';
      recoveryStatus.className=data.scheduler?.configured?'muted good':'muted warn';
    }catch(error){recoveryStatus.textContent=error.message;recoveryStatus.className='muted warn';}
    finally{button.disabled=false;}
  });
  document.getElementById('runRecoveryNow').addEventListener('click',async()=>{
    if(!blogSelect.value)return;
    const button=document.getElementById('runRecoveryNow');button.disabled=true;
    recoveryStatus.textContent='Executando diagnóstico local de indexação e prontidão AdSense…';
    try{
      const data=await jsonFetch('/api/integrations/recovery/run',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value})
      });
      renderRecoveryReport(data.report);
      recoveryStatus.textContent='Diagnóstico concluído e salvo. Nenhuma alteração foi feita no Blogger ou no AdSense.';
      recoveryStatus.className='muted good';
    }catch(error){recoveryStatus.textContent=error.message;recoveryStatus.className='muted warn';}
    finally{button.disabled=false;}
  });

  blogSelect.addEventListener('change',()=>{loadSaved().catch(displayError);loadLatestOnPageAudit().catch(displayError);loadRecoverySettings().catch(error=>{recoveryStatus.textContent=error.message;});});
  Promise.all([loadStatus(),loadBlogs()]).then(()=>Promise.all([loadSaved(),loadLatestOnPageAudit(),loadRecoverySettings()])).catch(displayError);
})();