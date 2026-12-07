(() => {
  const status = document.getElementById('connectionStatus');
  const authorize = document.getElementById('authorizeButton');
  const blogSelect = document.getElementById('blogSelect');
  const inspectButton = document.getElementById('inspectButton');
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
      if (raw.includes('search_console_inspections') || raw.includes('does not exist')) throw new Error('search_console_schema_migration_pending');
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
      search_console_schema_migration_pending:'A atualização estrutural 006 do banco Neon ainda não foi aplicada. Abra Configurações e aplique a atualização estrutural segura.',
      no_published_urls_for_blog:'Não foram encontradas URLs publicadas no catálogo sincronizado deste blog.'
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
  function diagnosis(item) {
    const coverage = String(item.coverageState || item.coverage_state || '').toLowerCase();
    const indexing = String(item.indexingState || item.indexing_state || '').toLowerCase();
    const robots = String(item.robotsTxtState || item.robots_txt_state || '').toLowerCase();
    const fetch = String(item.pageFetchState || item.page_fetch_state || '').toLowerCase();
    const verdict = String(item.verdict || '').toLowerCase();
    const googleCanonical=item.googleCanonical || item.google_canonical || '';
    const userCanonical=item.userCanonical || item.user_canonical || '';
    if (googleCanonical && userCanonical && googleCanonical !== userCanonical) return 'Canonical divergente';
    if (indexing.includes('unknown') || coverage.includes('unknown')) return 'Google não reconhece a URL';
    if (indexing.includes('indexed') && !indexing.includes('not_indexed')) return 'Indexada';
    if (coverage.includes('submitted and indexed') || coverage === 'indexed') return 'Indexada';
    if (robots.includes('disallowed')) return 'Bloqueada por robots.txt';
    if (fetch.includes('redirect_error') || coverage.includes('redirect')) return 'Erro de redirecionamento';
    if (fetch.includes('not_found') || fetch.includes('soft_404') || fetch.includes('server_error') || fetch.includes('access_denied')) return 'Falha de acesso';
    if (coverage.includes('crawled') && coverage.includes('not indexed')) return 'Rastreada, não indexada';
    if (coverage.includes('discovered') && coverage.includes('not indexed')) return 'Descoberta, não indexada';
    if (indexing.includes('not_indexed')) return 'Não indexada';
    if (verdict.includes('fail')) return 'Requer atenção';
    if (item.error === 'invalid_catalog_url') return 'URL inválida no catálogo';
    if (item.error === 'catalog_url_domain_mismatch') return 'URL de outro domínio';
    if (item.error) return 'Falha na consulta';
    return 'Sem diagnóstico conclusivo';
  }
  function renderRows(rows) {
    body.replaceChildren();
    if (!rows.length) {
      const tr=document.createElement('tr'),td=document.createElement('td');
      td.colSpan=8;td.textContent='Nenhum resultado disponível.';tr.appendChild(td);body.appendChild(tr);return;
    }
    for (const item of rows) {
      const tr=document.createElement('tr');
      const url=item.url || '';
      const userCanonical=item.userCanonical || item.user_canonical || '';
      const googleCanonical=item.googleCanonical || item.google_canonical || '';
      const values=[
        item.contentType || item.content_type || contentType(url),
        url,
        diagnosis(item),
        item.coverageState || item.coverage_state || item.indexingState || item.indexing_state || '—',
        [item.robotsTxtState || item.robots_txt_state,item.pageFetchState || item.page_fetch_state].filter(Boolean).join(' / ') || '—',
        userCanonical || '—',
        googleCanonical || '—',
        (item.lastCrawlTime || item.last_crawl_time) ? new Date(item.lastCrawlTime || item.last_crawl_time).toLocaleString('pt-BR') : '—'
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
    const resume=Boolean(savedProgress && savedProgress.offset>0 && savedProgress.offset<savedProgress.total &&
      window.confirm('Existe uma auditoria interrompida em '+savedProgress.offset+' de '+savedProgress.total+' URLs. Deseja continuar de onde parou?'));
    if(!resume) localStorage.removeItem(progressKey);
    let offset=resume?savedProgress.offset:0;
    let total=resume?savedProgress.total:0;
    let articles=resume?savedProgress.articles:0;
    let pages=resume?savedProgress.pages:0;
    let inspected=offset;
    let siteUrl=resume?(savedProgress.siteUrl||''):'';
    const allResults=resume?[]:[];
    try{
      if(resume){
        const saved=await jsonFetch('/api/integrations/search-console/inspections?blogId='+encodeURIComponent(blogSelect.value));
        allResults.push(...saved.inspections);
        renderRows(allResults);
      }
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
        allResults.push(...(data.results||[]));
        inspected+=data.inspected||0;
        if(data.hasMore && data.nextOffset!==null) {
          localStorage.setItem(progressKey,JSON.stringify({offset:data.nextOffset,total,articles,pages,siteUrl}));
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
  blogSelect.addEventListener('change',()=>loadSaved().catch(displayError));
  Promise.all([loadStatus(),loadBlogs()]).then(()=>loadSaved()).catch(displayError);
})();