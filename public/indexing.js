(() => {
  const status = document.getElementById('connectionStatus');
  const authorize = document.getElementById('authorizeButton');
  const blogSelect = document.getElementById('blogSelect');
  const inspectButton = document.getElementById('inspectButton');
  const sitemapButton = document.getElementById('sitemapButton');
  const authorizeSitemapButton = document.getElementById('authorizeSitemapButton');
  const actionStatus = document.getElementById('actionStatus');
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
      search_console_api_disabled:'A API Google Search Console ainda não está habilitada no projeto Google do aplicativo. Ative-a pelo link indicado nas instruções e tente novamente.',
      search_console_schema_migration_pending:'A atualização estrutural 006 do banco Neon ainda não foi aplicada. Abra Configurações e aplique a atualização estrutural segura.',
      no_published_urls_for_blog:'Não foram encontradas URLs publicadas no catálogo sincronizado deste blog.'
    };
    actionStatus.textContent = map[error.message] || error.message;
    actionStatus.className = 'muted warn';
    if (error.message === 'search_console_write_scope_required' && authorizeSitemapButton) {
      authorizeSitemapButton.hidden = false;
    }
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
  function renderRows(rows) {
    body.replaceChildren();
    if (!rows.length) {
      const tr=document.createElement('tr'),td=document.createElement('td');
      td.colSpan=6;td.textContent='Nenhum resultado disponível.';tr.appendChild(td);body.appendChild(tr);return;
    }
    for (const item of rows) {
      const tr=document.createElement('tr');
      const values=[
        item.url,
        item.verdict || item.error || 'Sem resultado',
        item.coverageState || item.indexingState || '—',
        [item.robotsTxtState,item.pageFetchState].filter(Boolean).join(' / ') || '—',
        item.googleCanonical || '—',
        item.lastCrawlTime ? new Date(item.lastCrawlTime).toLocaleString('pt-BR') : '—'
      ];
      values.forEach((value,index)=>{
        const td=document.createElement('td');
        if(index===0){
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
    renderRows(data.inspections.map(item=>({
      ...item,
      coverageState:item.coverage_state,
      indexingState:item.indexing_state,
      robotsTxtState:item.robots_txt_state,
      pageFetchState:item.page_fetch_state,
      googleCanonical:item.google_canonical,
      lastCrawlTime:item.last_crawl_time
    })));
  }
  authorize.addEventListener('click', async()=>{
    authorize.disabled=true;
    try{
      const data=await jsonFetch('/api/integrations/search-console/authorize',{
        method:'POST',headers:{'x-csrf-token':csrfToken()}
      });
      location.href=data.authorizationUrl;
    }catch(error){displayError(error);authorize.disabled=false;}
  });
  inspectButton.addEventListener('click', async()=>{
    if(!blogSelect.value)return;
    inspectButton.disabled=true;actionStatus.textContent='Consultando o Google URL Inspection API…';
    try{
      const data=await jsonFetch('/api/integrations/search-console/inspect',{
        method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value,maxUrls:Number(document.getElementById('urlLimit').value)})
      });
      renderRows(data.results);
      actionStatus.textContent='Auditoria concluída: '+data.inspected+' URLs consultadas em '+data.siteUrl+'. Os resultados foram salvos.';
      actionStatus.className='muted good';
    }catch(error){displayError(error);}
    finally{inspectButton.disabled=false;}
  });
  if (authorizeSitemapButton) authorizeSitemapButton.addEventListener('click', async()=>{
    authorizeSitemapButton.disabled=true;
    try{
      const data=await jsonFetch('/api/integrations/search-console/authorize-sitemap',{
        method:'POST',headers:{'x-csrf-token':csrfToken()}
      });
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
