(() => {
  const blogSelect = document.getElementById('blogSelect');
  const urlSelect = document.getElementById('urlSelect');
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const mobileRun = document.getElementById('mobileRun');
  const desktopRun = document.getElementById('desktopRun');
  let blogs = [];
  let proposalLifecycleRequest = 0;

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
  async function loadExistingProposalLifecycle() {
    const requestId = ++proposalLifecycleRequest;
    const selected = urlSelect.selectedOptions[0];
    const type = selected?.dataset.contentType;
    const documentId = selected?.dataset.documentId;
    if (!documentId || !['article','page'].includes(type) || !urlSelect.value) { document.getElementById('existingProposalLifecycle')?.remove(); return; }
    document.getElementById('existingProposalLifecycle')?.remove();
    try {
      const listUrl = type === 'page'
        ? '/api/page-proposals?blogId=' + encodeURIComponent(blogSelect.value)
        : '/api/proposals';
      const listed = await jsonFetch(listUrl);
      if (requestId !== proposalLifecycleRequest) return;
      const proposals = (listed.proposals || []).filter(item =>
        item.url === urlSelect.value && ['pending','applied'].includes(item.status));
      const proposal = proposals[0];
      if (!proposal) return;
      const panel = document.createElement('section');
      panel.id = 'existingProposalLifecycle';
      panel.className = 'card';
      const heading = document.createElement('h3');
      heading.textContent = 'Continuar proposta salva';
      const summary = document.createElement('p');
      summary.className = 'muted';
      summary.textContent = 'Há uma proposta individual salva para este documento: ' + (proposal.title || urlSelect.value) + '. Você pode continuar de onde parou.';
      const stateText = document.createElement('p');
      stateText.className = 'muted';
      stateText.setAttribute('role','status');
      const controls = document.createElement('div');
      controls.className = 'row';
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.textContent = 'Aprovar e agendar por 5 minutos';
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.textContent = 'Atualizar situação';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancelar agendamento';
      const restore = document.createElement('button');
      restore.type = 'button';
      restore.textContent = 'Restaurar versão original';
      controls.append(approve,refresh,cancel,restore);
      panel.append(heading,summary,stateText,controls);
      result.appendChild(panel);
      const root='/api/auto-apply';
      let latestJob=null;
      async function refreshState(){
        stateText.textContent='Consultando a situação da proposta…';
        const state=await jsonFetch(root+'/?documentType='+encodeURIComponent(type)+'&documentId='+encodeURIComponent(documentId));
        latestJob=Array.isArray(state.jobs)?state.jobs.find(job=>String(job.proposal_id)===String(proposal.id))||null:null;
        approve.hidden=proposal.status!=='pending' || Boolean(latestJob&&latestJob.status!=='cancelled');
        cancel.hidden=!(latestJob&&latestJob.status==='scheduled');
        restore.hidden=!(proposal.status==='applied'&&latestJob&&latestJob.status==='applied');
        stateText.textContent='Proposta: '+proposal.status+'.'+(latestJob?' Fila: '+latestJob.status+'.':' Ainda não foi agendada.');
        if(latestJob?.failure_code)stateText.textContent+=' Motivo: '+latestJob.failure_code+'.';
        if(latestJob?.due_at)stateText.textContent+=' Horário previsto: '+new Date(latestJob.due_at).toLocaleString()+'.';
      }
      approve.addEventListener('click',async()=>{
        if(!confirm('Autorizar esta proposta? O Blogger só será atualizado após cinco minutos e depois de nova conferência do conteúdo e do backup.'))return;
        approve.disabled=true;
        try{
          await jsonFetch(root+'/'+encodeURIComponent(type)+'/'+encodeURIComponent(proposal.id)+'/schedule',{
            method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},
            body:JSON.stringify({documentId})
          });
          await refreshState();
        }catch(error){stateText.textContent='Não foi possível agendar: '+error.message;}
        finally{approve.disabled=false;}
      });
      cancel.addEventListener('click',async()=>{
        if(!latestJob||latestJob.status!=='scheduled'||!confirm('Cancelar este agendamento?'))return;
        cancel.disabled=true;
        try{
          await jsonFetch(root+'/'+encodeURIComponent(latestJob.id)+'/cancel',{method:'POST',headers:{'X-CSRF-Token':csrfToken()}});
          await refreshState();
        }catch(error){stateText.textContent='Não foi possível cancelar: '+error.message;}
        finally{cancel.disabled=false;}
      });
      restore.addEventListener('click',async()=>{
        if(!confirm('Restaurar o HTML original salvo no backup? Esta ação escreve no Blogger.'))return;
        restore.disabled=true;
        try{
          const endpoint=type==='page'?'/api/page-proposals/':'/api/proposals/';
          await jsonFetch(endpoint+encodeURIComponent(proposal.id)+'/restore',{method:'POST',headers:{'X-CSRF-Token':csrfToken()}});
          stateText.textContent='Restauração concluída e verificada.';
          restore.hidden=true;
        }catch(error){stateText.textContent='Restauração bloqueada ou não confirmada: '+error.message;restore.disabled=false;}
      });
      refresh.addEventListener('click',()=>refreshState().catch(error=>{stateText.textContent='Falha ao consultar a fila: '+error.message;}));
      await refreshState();
    } catch(error) {
      if (requestId !== proposalLifecycleRequest) return;
      const panel=document.createElement('p');
      panel.id='existingProposalLifecycle';
      panel.className='muted warn';
      panel.textContent='Não foi possível recuperar uma proposta anterior: '+error.message;
      result.appendChild(panel);
    }
  }
  function showError(error) {
    const messages = {
      not_authenticated: 'Entre novamente para executar o diagnóstico.',
      pagespeed_rate_limited: 'Limite preventivo atingido. Aguarde um minuto antes de repetir.',
      pagespeed_quota_exceeded: 'A cota da API PageSpeed foi atingida. Tente mais tarde.',
      selected_blog_not_found: 'O blog selecionado não está mais ativo na sua conta. Atualize a lista e tente novamente.',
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
      option.textContent = 'Nenhum blog selecionado encontrado';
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
      opt.dataset.documentId = item.id;
      opt.dataset.contentType = item.contentType;
      opt.textContent = (item.contentType === 'page' ? '[Página] ' : '[Artigo] ') + item.title + ' — ' + item.url;
      urlSelect.appendChild(opt);
    }
    if (!urlSelect.options.length) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Nenhuma URL publicada encontrada. Atualize o catálogo na Central de Indexação.';
      urlSelect.appendChild(empty);
    }
    await loadExistingProposalLifecycle();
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
        const title = document.createElement('h3'); title.textContent = action.friendlyTitle || action.title;
        const area = document.createElement('p'); area.className = 'muted'; area.textContent = action.handlingLabel || 'Vamos avaliar a solução mais segura.';
        const detail = document.createElement('p'); detail.textContent = action.userExplanation || action.action;
        const reason = document.createElement('p'); reason.className = 'muted'; reason.textContent = action.nextStep || action.reason;
        box.append(title, detail, area, reason);
        const technical = document.createElement('details');
        const summary = document.createElement('summary'); summary.textContent = 'Ver detalhes técnicos';
        const technicalText = document.createElement('p'); technicalText.className = 'muted';
        technicalText.textContent = [action.area, 'alvo: ' + action.targetScope, 'risco: ' + action.risk, action.action, action.reason].join(' · ');
        technical.append(summary, technicalText);
        box.appendChild(technical);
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
    loadExistingProposalLifecycle().catch(()=>{});

    const selectedOption=urlSelect.selectedOptions[0];
    if(selectedOption?.dataset.documentId&&['article','page'].includes(selectedOption.dataset.contentType)){
      const actions=document.createElement('section');
      actions.className='item';
      const actionHeading=document.createElement('h3');
      actionHeading.textContent='Prévia de correção segura';
      const actionText=document.createElement('p');
      actionText.className='muted';
      actionText.textContent='A plataforma vai conferir novamente o documento publicado e usar este relatório salvo. A prévia não altera o Blogger.';
      const previewButton=document.createElement('button');
      previewButton.type='button';
      previewButton.textContent='Gerar prévia para este '+(selectedOption.dataset.contentType==='page'?'página':'artigo');
      const previewStatus=document.createElement('p');
      previewStatus.className='muted';
      actions.append(actionHeading,actionText,previewButton,previewStatus);
      result.appendChild(actions);
      previewButton.addEventListener('click',async()=>{
        previewButton.disabled=true;
        previewStatus.textContent='Conferindo documento e relatório salvo…';
        try{
          const type=selectedOption.dataset.contentType;
          const endpoint=type==='page'?'/api/pages/'+encodeURIComponent(selectedOption.dataset.documentId)+'/pagespeed-preview':'/api/posts/'+encodeURIComponent(selectedOption.dataset.documentId)+'/pagespeed-preview';
          const preview=await jsonFetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},body:JSON.stringify({reportId:data.id})});
          if(!preview.changed){
            previewStatus.textContent='Nenhuma correção automática segura correspondeu aos achados deste relatório. Nenhuma alteração foi feita.';
            return;
          }
          previewStatus.textContent=preview.candidates.length+' tipo(s) de ajuste encontrado(s). Revise todo o HTML antes de salvar a proposta.';
          const editor=document.createElement('textarea');
          editor.rows=14;editor.style.width='100%';editor.setAttribute('aria-label','HTML proposto para revisão');editor.value=preview.html;
          const saveButton=document.createElement('button');
          saveButton.type='button';saveButton.textContent='Salvar proposta e backup SHA-256';
          const saveStatus=document.createElement('p');saveStatus.className='muted';
          actions.append(editor,saveButton,saveStatus);
          saveButton.addEventListener('click',async()=>{
            if(!confirm('Você revisou o HTML acima e deseja salvar uma proposta com backup? Nada será publicado agora.'))return;
            saveButton.disabled=true;saveStatus.textContent='Conferindo novamente o Blogger e criando backup…';
            try{
              const type=preview.documentType;
              const proposalEndpoint=type==='page'?'/api/pages/'+encodeURIComponent(preview.page.id)+'/proposals':'/api/posts/'+encodeURIComponent(preview.article.id)+'/proposals';
              const saved=await jsonFetch(proposalEndpoint,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},body:JSON.stringify({html:editor.value})});
              proposalLifecycleRequest += 1;
              document.getElementById('existingProposalLifecycle')?.remove();
              const proposalId=String(saved.proposal.id);
              saveStatus.textContent='Proposta '+proposalId+' salva com backup SHA-256. Nada foi publicado.';
              const lifecycle=document.createElement('section');
              lifecycle.className='card';
              const lifecycleHeading=document.createElement('h3');
              lifecycleHeading.textContent='Aprovação e segurança da proposta';
              const lifecycleStatus=document.createElement('p');
              lifecycleStatus.className='muted';
              lifecycleStatus.setAttribute('role','status');
              const lifecycleActions=document.createElement('div');
              lifecycleActions.className='row';
              const scheduleButton=document.createElement('button');
              scheduleButton.type='button';
              scheduleButton.textContent='Aprovar e agendar para daqui a 5 minutos';
              const refreshButton=document.createElement('button');
              refreshButton.type='button';
              refreshButton.textContent='Atualizar situação';
              const cancelButton=document.createElement('button');
              cancelButton.type='button';
              cancelButton.textContent='Cancelar agendamento';
              cancelButton.hidden=true;
              const restoreButton=document.createElement('button');
              restoreButton.type='button';
              restoreButton.textContent='Restaurar versão original';
              restoreButton.hidden=true;
              lifecycleActions.append(scheduleButton,refreshButton,cancelButton,restoreButton);
              lifecycle.append(lifecycleHeading,lifecycleStatus,lifecycleActions);
              actions.appendChild(lifecycle);
              const documentId=String(type==='page'?preview.page.id:preview.article.id);
              const documentType=type==='page'?'page':'article';
              const apiRoot='/api/auto-apply';
              async function refreshLifecycle(){
                lifecycleStatus.textContent='Consultando a fila segura…';
                try{
                  const state=await jsonFetch(apiRoot+'/?documentType='+encodeURIComponent(documentType)+'&documentId='+encodeURIComponent(documentId));
                  const jobs=Array.isArray(state.jobs)?state.jobs:[];
                  const latest=jobs.find(job=>String(job.proposal_id)===proposalId)||null;
                  scheduleButton.hidden=Boolean(latest&&latest.status!=='cancelled');
                  cancelButton.hidden=!(latest&&latest.status==='scheduled');
                  restoreButton.hidden=!(latest&&latest.status==='applied');
                  if(!latest){
                    lifecycleStatus.textContent='Proposta salva e backup íntegro. A publicação ainda não foi autorizada. Use o botão de aprovação somente quando quiser iniciar a contagem de cinco minutos.';
                  }else{
                    lifecycleStatus.textContent='Situação da fila: '+latest.status+'. Agendamento: '+(latest.due_at?new Date(latest.due_at).toLocaleString():'não informado')+'.'+(latest.failure_code?' Motivo: '+latest.failure_code+'.':'');
                  }
                }catch(error){
                  lifecycleStatus.textContent='Não foi possível consultar a situação: '+error.message;
                }
              }
              scheduleButton.addEventListener('click',async()=>{
                if(!confirm('Aprovar esta proposta individual? Se confirmar, o sistema poderá enviar a correção ao Blogger após cinco minutos, depois de conferir novamente o conteúdo e o backup. Você poderá cancelar enquanto o trabalho ainda estiver aguardando.'))return;
                scheduleButton.disabled=true;
                try{
                  const result=await jsonFetch(apiRoot+'/'+encodeURIComponent(documentType)+'/'+encodeURIComponent(proposalId)+'/schedule',{
                    method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},
                    body:JSON.stringify({documentId})
                  });
                  lifecycleStatus.textContent=result.message||'Aprovação registrada. O processamento está agendado para cinco minutos.';
                  await refreshLifecycle();
                }catch(error){lifecycleStatus.textContent='Agendamento recusado: '+error.message;}
                finally{scheduleButton.disabled=false;}
              });
              cancelButton.addEventListener('click',async()=>{
                if(!confirm('Cancelar o agendamento desta correção?'))return;
                cancelButton.disabled=true;
                try{
                  const state=await jsonFetch(apiRoot+'/?documentType='+encodeURIComponent(documentType)+'&documentId='+encodeURIComponent(documentId));
                  const job=Array.isArray(state.jobs)?state.jobs.find(item=>String(item.proposal_id)===proposalId)||null:null;
                  if(!job||job.status!=='scheduled')throw new Error('O trabalho já não está aguardando e não pode ser cancelado.');
                  await jsonFetch(apiRoot+'/'+encodeURIComponent(job.id)+'/cancel',{method:'POST',headers:{'X-CSRF-Token':csrfToken()}});
                  lifecycleStatus.textContent='Agendamento cancelado. Nenhuma nova escrita será iniciada por este trabalho.';
                  await refreshLifecycle();
                }catch(error){lifecycleStatus.textContent='Não foi possível cancelar: '+error.message;await refreshLifecycle();}
                finally{cancelButton.disabled=false;}
              });
              restoreButton.addEventListener('click',async()=>{
                if(!confirm('Restaurar o HTML original deste backup? Isso fará uma escrita no Blogger e só deve ser usado depois de confirmar que a proposta foi aplicada.'))return;
                restoreButton.disabled=true;
                try{
                  const endpoint=documentType==='page'?'/api/page-proposals/':'/api/proposals/';
                  const result=await jsonFetch(endpoint+encodeURIComponent(proposalId)+'/restore',{method:'POST',headers:{'X-CSRF-Token':csrfToken()}});
                  lifecycleStatus.textContent=result.verified||result.restoredBackupId?'Versão original restaurada e verificada.':'Solicitação de restauração concluída; confira a resposta antes de continuar.';
                  restoreButton.hidden=true;
                }catch(error){lifecycleStatus.textContent='Restauração bloqueada ou não concluída: '+error.message;restoreButton.disabled=false;}
              });
              refreshButton.addEventListener('click',refreshLifecycle);
              await refreshLifecycle();
            }catch(error){saveStatus.textContent='Não foi possível salvar a proposta: '+error.message;saveButton.disabled=false;}
          });
        }catch(error){previewStatus.textContent='Prévia bloqueada: '+error.message;}
        finally{previewButton.disabled=false;}
      });
    }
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

  // Durable, browser-resumable batch runner: one PSI request per step, spaced to honor 2/min/user.
  const batchPanel = document.createElement('section');
  batchPanel.className = 'card';
  batchPanel.innerHTML = '<h2>Analisar todos os artigos e páginas</h2><p class="muted">A plataforma percorre todas as páginas publicadas do blog selecionado, uma por vez, em celular e computador. O progresso fica salvo no banco e pode ser retomado se você sair e voltar. Cada URL recebe medições oficiais do Google; os problemas são organizados para orientar as próximas correções.</p><div class="row"><button id="startBatch" type="button">Analisar o blog inteiro</button><button id="retryBatch" type="button" disabled>Repetir análises com falha</button></div><p id="batchStatus" class="muted" role="status" aria-live="polite">Nenhuma análise completa iniciada.</p><progress id="batchProgress" max="1" value="0" style="width:100%"></progress><p id="batchCounts" class="muted"></p><div id="batchIssues" aria-live="polite"></div>';
  document.querySelector('main.wrap').insertBefore(batchPanel, result.closest('.card'));
  const startBatch = document.getElementById('startBatch');
  const retryBatch = document.getElementById('retryBatch');
  const batchStatus = document.getElementById('batchStatus');
  const batchProgress = document.getElementById('batchProgress');
  const batchCounts = document.getElementById('batchCounts');
  const batchIssues = document.getElementById('batchIssues');
  let activeBatchId = localStorage.getItem('pagespeedActiveBatch:' + (blogSelect.value || ''));
  let batchTimer = null;
  let batchBusy = false;
  function paintBatch(batch) {
    batchProgress.max = Math.max(1, batch.total);
    batchProgress.value = batch.completed + batch.failed;
    batchCounts.textContent = batch.completed + ' concluídas · ' + batch.failed + ' falhas · ' + batch.pending + ' pendentes · ' + batch.running + ' em andamento · ' + batch.total + ' consultas';
    batchStatus.textContent = 'Auditoria #' + batch.id + ' — ' + batch.status;
    batchStatus.className = 'muted ' + (batch.status === 'completed' ? 'good' : batch.failed ? 'warn' : '');
    retryBatch.disabled = batch.failed < 1;
    startBatch.disabled = ['queued','running'].includes(batch.status);
  }
  function renderBatchSummary(data) {
    batchIssues.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Problemas encontrados em vários artigos e páginas';
    batchIssues.appendChild(heading);
    const issues = Array.isArray(data.issues) ? data.issues : [];
    if (!issues.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'Nenhum problema recorrente foi identificado nos relatórios concluídos.';
      batchIssues.appendChild(empty);
      return;
    }
    for (const issue of issues) {
      const card = document.createElement('article');
      card.className = 'item';
      const title = document.createElement('h3');
      title.textContent = issue.title || issue.id;
      const coverage = document.createElement('p');
      coverage.className = 'muted';
      coverage.textContent = issue.urlCount + ' página(s) afetada(s) · ' + issue.mobileCount + ' medições mobile · ' + issue.desktopCount + ' medições desktop';
      const explanation = document.createElement('p');
      explanation.textContent = issue.explanation || 'O PageSpeed identificou um ponto que merece investigação.';
      const next = document.createElement('p');
      next.className = 'muted';
      next.textContent = issue.possibleSharedCause
        ? 'Possível causa compartilhada: aparece em várias páginas e pode estar ligada ao tema ou a um recurso comum. Ainda precisa ser confirmada.'
        : (issue.nextStep || issue.handlingLabel || 'A origem precisa ser verificada antes de corrigir.');
      card.append(title, coverage, explanation, next);
      batchIssues.appendChild(card);
    }
  }
  async function loadBatchSummary() {
    if (!activeBatchId) return;
    const data = await jsonFetch('/api/integrations/pagespeed/batches/' + encodeURIComponent(activeBatchId) + '/summary');
    renderBatchSummary(data);
  }
  async function loadBatch() {
    if (!activeBatchId) return null;
    const data = await jsonFetch('/api/integrations/pagespeed/batches/' + encodeURIComponent(activeBatchId));
    paintBatch(data.batch);
    if (['completed','partial','failed'].includes(data.batch.status)) {
      await loadBatchSummary().catch(() => {});
    }
    return data.batch;
  }
  async function recoverBatchForBlog() {
    if (!blogSelect.value) return null;
    const storageKey='pagespeedActiveBatch:'+blogSelect.value;
    const storedId=localStorage.getItem(storageKey);
    try {
      const recovered=await jsonFetch('/api/integrations/pagespeed/batches?blogId='+encodeURIComponent(blogSelect.value));
      activeBatchId=recovered.batch?.id?String(recovered.batch.id):null;
      if(activeBatchId){
        localStorage.setItem(storageKey,activeBatchId);
        return await loadBatch();
      }
      if(storedId){
        activeBatchId=storedId;
        try{return await loadBatch();}
        catch{localStorage.removeItem(storageKey);activeBatchId=null;}
      }
      return null;
    } catch(error) {
      if(storedId){
        activeBatchId=storedId;
        return await loadBatch();
      }
      throw error;
    }
  }
  function scheduleBatchStep(delay = 31000) {
    clearTimeout(batchTimer);
    batchTimer = setTimeout(runBatchStep, delay);
  }
  async function runBatchStep() {
    if (!activeBatchId || batchBusy) return;
    batchBusy = true;
    try {
      const data = await jsonFetch('/api/integrations/pagespeed/batches/' + encodeURIComponent(activeBatchId) + '/step', {
        method:'POST', headers:{'X-CSRF-Token':csrfToken()}
      });
      paintBatch(data.batch);
      if (data.batch.pending > 0 || data.batch.running > 0 || ['queued','running'].includes(data.batch.status)) {
        batchStatus.textContent += ' · próxima consulta em aproximadamente 31 segundos';
        scheduleBatchStep(31000);
      } else {
        batchStatus.textContent = 'Análise do blog finalizada. Veja abaixo os problemas que aparecem em várias páginas.';
        await loadBatchSummary().catch(error => { batchIssues.textContent = 'Não foi possível carregar o resumo dos problemas: ' + error.message; });
      }
    } catch (error) {
      if (error.message === 'pagespeed_rate_limited') {
        batchStatus.textContent = 'Limite preventivo: aguardando 35 segundos para continuar.';
        scheduleBatchStep(35000);
      } else {
        try { await loadBatch(); } catch {}
        if (error.message === 'pagespeed_quota_exceeded') {
          batchStatus.textContent = 'Cota do Google atingida. A fila foi preservada; tente retomar mais tarde.';
        } else {
          batchStatus.textContent = 'A fila foi preservada. ' + error.message + ' Consulte as falhas ou tente novamente.';
          batchStatus.className = 'muted warn';
        }
      }
    } finally { batchBusy = false; }
  }
  startBatch.addEventListener('click', async () => {
    if (!blogSelect.value) { batchStatus.textContent = 'Selecione um dos seus blogs ativos.'; return; }
    if (!confirm('Analisar todos os artigos e páginas publicados deste blog em celular e computador? Cada página será processada individualmente, respeitando o intervalo de segurança da API do Google.')) return;
    startBatch.disabled = true;
    try {
      const data = await jsonFetch('/api/integrations/pagespeed/batches', {
        method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken()},
        body:JSON.stringify({blogId:blogSelect.value})
      });
      activeBatchId = String(data.batch.id);
      localStorage.setItem('pagespeedActiveBatch:' + blogSelect.value, activeBatchId);
      paintBatch(data.batch);
      scheduleBatchStep(0);
    } catch (error) { batchStatus.textContent = error.message; startBatch.disabled = false; }
  });
  retryBatch.addEventListener('click', async () => {
    if (!activeBatchId || !confirm('Recolocar na fila somente as consultas que falharam?')) return;
    try {
      const data = await jsonFetch('/api/integrations/pagespeed/batches/' + encodeURIComponent(activeBatchId) + '/retry-failed', {
        method:'POST', headers:{'X-CSRF-Token':csrfToken()}
      });
      paintBatch(data.batch);
      scheduleBatchStep(0);
    } catch (error) { batchStatus.textContent = error.message; }
  });
  urlSelect.addEventListener('change',()=>loadExistingProposalLifecycle().catch(showError));
  blogSelect.addEventListener('change', async () => {
    clearTimeout(batchTimer);
    try {
      const batch=await recoverBatchForBlog();
      if (batch && (batch.pending > 0 || batch.running > 0 || ['queued','running'].includes(batch.status))) scheduleBatchStep(0);
      if (!batch) {
        batchStatus.textContent = 'Nenhuma auditoria salva para este blog.';
        batchCounts.textContent = '';
        batchProgress.value = 0;
        batchIssues.replaceChildren();
      }
    } catch (error) { batchStatus.textContent = 'Não foi possível recuperar a auditoria salva: ' + error.message; }
  });

  blogSelect.addEventListener('change',()=>loadUrls().catch(showError));
  mobileRun.addEventListener('click',()=>run('mobile',mobileRun));
  desktopRun.addEventListener('click',()=>run('desktop',desktopRun));
  loadBlogs().then(async ()=>{
    status.textContent='Catálogo carregado. Escolha uma URL para analisar.';
    try {
      const batch=await recoverBatchForBlog();
      if (batch && (batch.pending > 0 || batch.running > 0 || ['queued','running'].includes(batch.status))) scheduleBatchStep(0);
      if (!batch) batchStatus.textContent='Nenhuma auditoria salva para este blog.';
    } catch (error) { batchStatus.textContent = 'Não foi possível recuperar a auditoria salva: ' + error.message; }
  }).catch(showError);
})();