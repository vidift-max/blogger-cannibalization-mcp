(() => {
  const blogSelect = document.getElementById('blogSelect');
  const urlSelect = document.getElementById('urlSelect');
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const mobileRun = document.getElementById('mobileRun');
  const desktopRun = document.getElementById('desktopRun');
  let blogs = [];

  function csrfToken() {
    const item = document.cookie.split('; ').find(value => value.startsWith('csrf='));
    return item ? decodeURIComponent(item.slice(5)) : '';
  }
  async function jsonFetch(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Falha ao consultar PageSpeed.');
    return data;
  }
  function showError(error) {
    const messages = {
      not_authenticated: 'Entre novamente para executar o diagnóstico.',
      pagespeed_rate_limited: 'Limite preventivo atingido. Aguarde um minuto antes de repetir.',
      pagespeed_quota_exceeded: 'A cota da API PageSpeed foi atingida. Tente mais tarde.',
      pagespeed_url_not_in_catalog: 'A URL não pertence ao catálogo publicado deste blog. Atualize o catálogo e tente novamente.',
      pagespeed_request_rejected: 'O Google recusou a consulta. Verifique a cota e a configuração da API.',
      pagespeed_timeout: 'A análise demorou mais que o limite permitido. Tente novamente.',
      pagespeed_schema_migration_pending: 'A estrutura do histórico PageSpeed ainda não foi aplicada. Abra Configurações e execute a migração pendente antes de salvar relatórios.'
    };
    status.textContent = messages[error.message] || error.message;
    status.className = 'muted warn';
  }
  async function loadBlogs() {
    const data = await jsonFetch('/api/integrations/pagespeed/blogs');
    blogs = data.blogs || [];
    blogSelect.replaceChildren();
    for (const blog of blogs) {
      const option = document.createElement('option');
      option.value = blog.id;
      option.textContent = blog.name + ' — ' + blog.url;
      blogSelect.appendChild(option);
    }
    if (!blogs.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Nenhum blog-piloto encontrado';
      blogSelect.appendChild(option);
      return;
    }
    await loadUrls();
  }
  async function loadUrls() {
    urlSelect.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Carregando URLs do catálogo…';
    urlSelect.appendChild(option);
    const data = await jsonFetch('/api/integrations/pagespeed/blogs?blogId=' + encodeURIComponent(blogSelect.value));
    urlSelect.replaceChildren();
    for (const item of data.urls || []) {
      const opt = document.createElement('option');
      opt.value = item.url;
      opt.textContent = (item.contentType === 'page' ? '[Página] ' : '[Artigo] ') + item.title + ' — ' + item.url;
      urlSelect.appendChild(opt);
    }
    if (!urlSelect.options.length) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Nenhuma URL publicada encontrada. Atualize o catálogo na Central de Indexação.';
      urlSelect.appendChild(empty);
    }
  }
  function metric(label, value, suffix = '') {
    const card = document.createElement('div');
    card.className = 'metric';
    const strong = document.createElement('strong');
    strong.textContent = value === null || value === undefined ? '—' : value + suffix;
    const small = document.createElement('span');
    small.textContent = label;
    card.append(strong, small);
    return card;
  }
  function render(data) {
    const report = data.report;
    result.replaceChildren();
    const scores = document.createElement('div');
    scores.className = 'grid';
    for (const [key, label] of [['performance','Desempenho'],['accessibility','Acessibilidade'],['best-practices','Boas práticas'],['seo','SEO']]) {
      scores.appendChild(metric(label, report.categories[key], '/100'));
    }
    result.appendChild(scores);
    if (report.fieldData) {
      const fieldHeading = document.createElement('h3');
      fieldHeading.textContent = 'Experiência real de usuários (CrUX)';
      result.appendChild(fieldHeading);
      const fieldStatus = document.createElement('p');
      fieldStatus.className = 'muted';
      fieldStatus.textContent = 'Classificação geral: ' + (report.fieldData.overallCategory || 'não informada') + '. Os dados de campo podem não existir para URLs com pouco tráfego.';
      result.appendChild(fieldStatus);
      const fieldGrid = document.createElement('div');
      fieldGrid.className = 'grid';
      for (const [id, item] of Object.entries(report.fieldData.metrics || {})) {
        fieldGrid.appendChild(metric(id.replaceAll('_',' '), item.percentile, (item.unit === 'ms' ? ' ms' : item.unit === 'bytes' ? ' bytes' : '') + ' · ' + (item.category || '')));
      }
      result.appendChild(fieldGrid);
    }
    const heading = document.createElement('h3');
    heading.textContent = 'Métricas de laboratório — ' + (data.strategy === 'mobile' ? 'Celular' : 'Computador');
    result.appendChild(heading);
    const metrics = document.createElement('div');
    metrics.className = 'grid';
    const metricNames = {
      'largest-contentful-paint':'LCP','interaction-to-next-paint':'INP (quando disponível)',
      'cumulative-layout-shift':'CLS','first-contentful-paint':'FCP','speed-index':'Speed Index','total-blocking-time':'Total Blocking Time'
    };
    for (const [id,label] of Object.entries(metricNames)) {
      const item = report.metrics[id];
      if (item) metrics.appendChild(metric(label, item.displayValue || item.numericValue, ''));
    }
    result.appendChild(metrics);
    if (report.remediationPlan) {
      const planHeading = document.createElement('h3');
      planHeading.textContent = 'Plano de correções sugeridas — revisão técnica';
      result.appendChild(planHeading);
      const summary = document.createElement('p');
      summary.className = 'muted';
      summary.textContent = report.remediationPlan.summary.total + ' recomendações · ' + report.remediationPlan.summary.high + ' prioritárias · ' + report.remediationPlan.summary.reviewRequired + ' aguardam revisão. Nenhuma proposta foi gravada e nenhuma alteração foi executada.';
      result.appendChild(summary);
      for (const action of report.remediationPlan.actions) {
        const box = document.createElement('article'); box.className = 'item';
        const title = document.createElement('h3'); title.textContent = action.title + ' · ' + action.priority.toUpperCase();
        const area = document.createElement('p'); area.className = 'muted'; area.textContent = action.area + ' · alvo provável: ' + action.targetScope + ' · risco: ' + action.risk;
        const detail = document.createElement('p'); detail.textContent = action.action;
        const reason = document.createElement('p'); reason.className = 'muted'; reason.textContent = action.reason;
        box.append(title, area, detail, reason);
        for (const evidence of action.evidence || []) {
          const evidenceLine = document.createElement('p');
          evidenceLine.className = 'muted';
          evidenceLine.textContent = [
            evidence.selector ? 'Seletor: ' + evidence.selector : '',
            evidence.url ? 'Recurso: ' + evidence.url : '',
            evidence.snippet ? 'Elemento: ' + evidence.snippet : '',
            evidence.wastedMs !== null ? 'Tempo desperdiçado: ' + evidence.wastedMs + ' ms' : '',
            evidence.wastedBytes !== null ? 'Bytes desperdiçados: ' + evidence.wastedBytes : ''
          ].filter(Boolean).join(' · ');
          if (evidenceLine.textContent) box.appendChild(evidenceLine);
        }
        result.appendChild(box);
      }
    }
    for (const [title, items] of [['Oportunidades de melhoria',report.opportunities],['Diagnósticos',report.diagnostics]]) {
      const h = document.createElement('h3'); h.textContent = title; result.appendChild(h);
      if (!items.length) { const p=document.createElement('p');p.className='muted';p.textContent='Nenhum item relevante retornado nesta categoria.';result.appendChild(p);continue; }
      for (const item of items) {
        const box=document.createElement('article');box.className='item';
        const h3=document.createElement('h3');h3.textContent=item.title;
        const p=document.createElement('p');p.className='muted';p.textContent=[item.displayValue,item.savingsMs ? 'Economia estimada: '+item.savingsMs+' ms' : '',item.savingsBytes ? 'Redução estimada: '+item.savingsBytes+' bytes' : ''].filter(Boolean).join(' · ');
        box.append(h3,p);result.appendChild(box);
      }
    }
    const note=document.createElement('p');note.className='muted';note.textContent=report.dataCaveat+' Esta medição não é uma garantia de ranking e não substitui os dados reais de campo.';
    result.appendChild(note);
    status.textContent='Diagnóstico salvo. ID '+data.id+' · '+new Date(data.createdAt).toLocaleString();
    status.className='muted good';
  }
  async function run(strategy, button) {
    if (!blogSelect.value || !urlSelect.value) { status.textContent='Selecione um blog e uma URL.';return; }
    mobileRun.disabled = desktopRun.disabled = true;
    status.textContent='Consultando PageSpeed Insights. Isso pode levar até 45 segundos…';
    status.className='muted';
    try {
      const data=await jsonFetch('/api/integrations/pagespeed/run',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},body:JSON.stringify({blogId:blogSelect.value,url:urlSelect.value,strategy})});
      render(data);
    } catch(error) { showError(error); }
    finally { mobileRun.disabled=desktopRun.disabled=false; }
  }
  blogSelect.addEventListener('change',()=>loadUrls().catch(showError));
  mobileRun.addEventListener('click',()=>run('mobile',mobileRun));
  desktopRun.addEventListener('click',()=>run('desktop',desktopRun));
  loadBlogs().then(()=>{status.textContent='Catálogo carregado. Escolha uma URL para analisar.';}).catch(showError);
})();