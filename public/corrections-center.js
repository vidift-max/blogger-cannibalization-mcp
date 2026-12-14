(() => {
  const $ = id => document.getElementById(id);
  const blogSelect = $('blogSelect'), filterSelect = $('filterSelect');
  let findings = [], selected = new Set(), blogs = [], overview = null, issueStates = [], showAllFindings = false, showAllResolved = false, issueStatesTruncated = false;
  const priorityRank = {critical:0,high:1,medium:2,low:3};
  const priorityValue = value => { const key=String(value||'low').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); return ({critica:'critical',alta:'high',media:'medium',baixa:'low'})[key]||key; };
  const parseReport = value => {
    if (typeof value === 'string') { try { return JSON.parse(value); } catch { return {}; } }
    return value && typeof value === 'object' ? value : {};
  };
  async function getJson(url) {
    const response = await fetch(url,{credentials:'same-origin',cache:'no-store'});
    const data = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(data.message||data.error||'Falha ao consultar diagnósticos.');
    return data;
  }
  function addFinding(map,item) {
    if(!item.url || !item.code) return;
    const key=item.url+'::'+item.code;
    const safety=window.CorrectionClassifier.classifyCorrectionFinding(item);
    const old=map.get(key);
    if(old) {
      old.sources.add(item.source);
      old.evidence.push(...(item.evidence||[]));
      if(priorityRank[item.priority]<priorityRank[old.priority])old.priority=item.priority;
      if(item.action && !old.action)old.action=item.action;
      if(item.reason && !old.reason)old.reason=item.reason;
      if(item.date && (!old.date||item.date>old.date))old.date=item.date;
      if(item.savingsMs)old.savingsMs=Math.max(old.savingsMs||0,item.savingsMs);
      if(item.savingsBytes)old.savingsBytes=Math.max(old.savingsBytes||0,item.savingsBytes);
      return;
    }
    map.set(key,{
      key,url:item.url,code:item.code,title:item.title||item.code,area:item.area||'SEO e qualidade',
      priority:item.priority||'low',risk:item.risk||'unknown',action:item.action||'Investigar a causa e preparar uma correção revisável.',
      reason:item.reason||'O diagnóstico encontrou um sinal que precisa ser validado.',
      date:item.date||null,source:item.source||'diagnóstico',sources:new Set([item.source||'diagnóstico']),
      evidence:[...(item.evidence||[])],automatic:safety.automatic,classification:safety.classification,safetyLabel:safety.label,safetyReason:safety.reason,savingsMs:item.savingsMs||null,savingsBytes:item.savingsBytes||null,
      contentType:item.contentType||'conteúdo',freshness:item.freshness||null
    });
  }
  function normalizeOverview(data) {
    const map=new Map(), sources=data.sources||{};
    const onPageRow=sources.onPage, onPage=parseReport(onPageRow?.report);
    for(const page of onPage.results||[]) for(const issue of page.issues||[]) {
      addFinding(map,{
        url:page.url,code:issue.code,title:issue.diagnosis||issue.code,area:'SEO on-page',
        priority:priorityValue(issue.priority||'BAIXA'),
        action:issue.recommendation,reason:issue.diagnosis,date:onPageRow?.created_at,
        source:'Auditoria SEO',contentType:page.contentType,evidence:issue.evidence||[]
      });
    }
    const cannibalizationRow=sources.cannibalization;
    const cannibalization=parseReport(cannibalizationRow?.result);
    for(const pair of cannibalization.findings||[]) {
      const related=Array.isArray(pair.posts)?pair.posts:[];
      for(const document of related) {
        addFinding(map,{
          url:document.url,
          code:'cannibalization:'+related.map(item=>String(item.id)).sort().join(':'),
          title:'Possível conflito entre conteúdos: '+(document.title||document.url),
          area:'Canibalização e intenção de busca',
          priority:String(pair.risk||'').toUpperCase()==='HIGH'||pair.classification==='canibalizacao_provavel'?'high':'medium',
          risk:pair.risk,
          action:pair.recommendation||'Comparar intenção de busca, conteúdo e dados do Search Console antes de decidir.',
          reason:'Sinal de similaridade entre "'+(related[0]?.title||'conteúdo')+'" e "'+(related[1]?.title||'conteúdo relacionado')+'". Similaridade é indício, não prova de canibalização.',
          date:cannibalizationRow?.created_at,
          source:'Análise de canibalização',
          evidence:[...(pair.shared_terms||[]),...(pair.shared_phrases||[])].slice(0,10),
          contentType:String(document.id).startsWith('page:')?'page':'article'
        });
      }
    }
    const recoveryRow=sources.recovery, recovery=parseReport(recoveryRow?.report);
    for(const item of recovery.seoIntelligence?.cases||[]) {
      for(const signal of item.signals||[]) {
        addFinding(map,{
          url:item.url,code:signal.code,title:item.diagnosis,area:(item.categories||[]).join(', ')||'SEO / Indexação',
          priority:priorityValue(signal.priority||item.priority||'low'),
          action:item.nextStep,reason:item.diagnosis,date:recoveryRow?.created_at,
          source:signal.source==='search_console'?'Search Console':'Inteligência SEO',
          evidence:item.evidence||[],freshness:item.freshness
        });
      }
    }
    // Fallback: classify saved Search Console inspections when no recovery report exists.
    if(!recovery.seoIntelligence?.cases?.length) for(const row of sources.inspections||[]) {
      const state=String(row.coverage_state||row.indexing_state||'').toLowerCase();
      const robots=String(row.robots_txt_state||'').toLowerCase();
      const fetch=String(row.page_fetch_state||'').toLowerCase();
      let code='',title='',priority='medium',action='';
      if(row.inspection_error){code='inspection_error';title='Falha na inspeção do Search Console';priority='high';action='Verificar permissões, disponibilidade e cota antes de repetir.';}
      else if(robots.includes('disallowed')){code='robots_block';title='Bloqueio em robots.txt';priority='critical';action='Revisar a regra no Blogger; não alterar automaticamente.';}
      else if(fetch.includes('not found')||fetch.includes('soft 404')){code='not_found_or_soft_404';title='URL não encontrada ou soft 404';priority='high';action='Abrir a URL e confirmar conteúdo antes de restaurar ou redirecionar.';}
      else if(row.google_canonical&&row.user_canonical&&row.google_canonical!==row.user_canonical){code='canonical_mismatch';title='Divergência de URL canônica';priority='high';action='Comparar canonical, conteúdo e redirecionamentos.';}
      else if(state.includes('crawled')&&state.includes('not indexed')){code='crawled_not_indexed';title='Rastreada, mas não indexada';priority='medium';action='Revisar utilidade, duplicidade, canonical e links internos.';}
      else if(state.includes('discovered')&&state.includes('not indexed')){code='discovered_not_indexed';title='Descoberta, ainda não indexada';priority='medium';action='Verificar sitemap e links internos relevantes e aguardar rastreamento.';}
      if(code)addFinding(map,{url:row.url,code,title,priority,action,reason:title,source:'Search Console',date:row.inspected_at,evidence:[row.coverage_state,row.page_fetch_state,row.inspection_error].filter(Boolean)});
    }
    for(const row of sources.pageSpeedReports||[]) {
      const report=parseReport(row.report);
      for(const action of report.remediationPlan?.actions||[]) addFinding(map,{
        url:row.url,code:'pagespeed:'+action.id,title:action.title,area:action.area||'Desempenho',
        priority:action.priority||'low',risk:action.risk,action:action.action,reason:action.reason,
        date:row.created_at,source:'PageSpeed '+(row.strategy==='mobile'?'celular':'computador'),
        evidence:action.evidence||[],savingsMs:action.savingsMs,savingsBytes:action.savingsBytes
      });
    }
    const rows=[...map.values()];
    const rootCounts=new Map();
    rows.forEach(item=>rootCounts.set(item.code,(rootCounts.get(item.code)||new Set()).add(item.url)));
    rows.forEach(item=>item.affectedCount=rootCounts.get(item.code)?.size||1);
    return rows.sort((a,b)=>(priorityRank[a.priority]??9)-(priorityRank[b.priority]??9)||b.affectedCount-a.affectedCount||a.url.localeCompare(b.url));
  }
  function guide(item) {
    const steps=['Abra a publicação correspondente no Blogger e confira o diagnóstico e a evidência.'];
    if(item.code.includes('robots')||item.code.includes('canonical')||item.code.includes('not_found')||item.code.includes('redirect')) {
      steps.push('No Blogger, confira Configurações → Rastreadores e indexação, a URL publicada e os redirecionamentos personalizados.');
      steps.push('Não altere robots.txt, canonical, URL ou redirecionamento sem confirmar qual endereço deve permanecer indexável.');
    } else if(item.code.includes('image')||item.area.includes('Imagens')) {
      steps.push('Localize a imagem e confirme sua função. Não invente texto alternativo; imagens decorativas podem manter alt vazio.');
      steps.push('Preserve a URL original e confira proporção, qualidade e carregamento no celular.');
    } else if(item.code.startsWith('pagespeed:')) {
      steps.push('Abra a auditoria PageSpeed correspondente e identifique o elemento/recurso apontado.');
      steps.push('Se envolver tema, CSS, JavaScript, fontes ou terceiros, faça backup do tema e teste em cópia antes de aplicar.');
    } else if(item.code.includes('title')||item.code.includes('content')||item.code.includes('duplicate')) {
      steps.push('Compare o título, a intenção de busca e o conteúdo com os demais artigos do blog.');
      steps.push('Prepare uma proposta editorial diferenciada. Não reescreva nem publique sem prévia e aprovação.');
    } else {
      steps.push('Acesse Tema → Editar HTML apenas se a causa estiver no tema; faça backup antes de qualquer edição.');
      steps.push('Altere somente o trecho comprovadamente relacionado ao problema e teste páginas e dispositivos.');
    }
    steps.push('Depois da alteração aprovada, confira a página publicada e execute novamente as auditorias relevantes.');
    return steps;
  }
  function badge(text,cls=''){const el=document.createElement('span');el.className='badge '+cls;el.textContent=text;return el;}
  function renderSummary(){
    const total=findings.length,high=findings.filter(x=>x.priority==='high'||x.priority==='critical').length;
    const seo=findings.filter(x=>!x.code.startsWith('pagespeed:')).length;
    const performance=findings.filter(x=>x.code.startsWith('pagespeed:')).length;
    const repeated=[...new Set(findings.filter(x=>x.affectedCount>1).map(x=>x.code))].length;
    $('summary').replaceChildren();
    [['Problemas encontrados',total],['Críticos e altos',high],['SEO e indexação',seo],['Desempenho',performance],['Causas repetidas',repeated],['Automáticos seguros',findings.filter(x=>x.automatic).length]].forEach(([label,value])=>{
      const box=document.createElement('div');box.className='metric';const strong=document.createElement('strong');strong.textContent=value;const small=document.createElement('span');small.textContent=label;box.append(strong,small);$('summary').append(box);
    });
  }
  function render(){
    const root=$('issues');root.replaceChildren();
    const filter=filterSelect.value;
    const visible=findings.filter(x=>filter==='all'||(filter==='safe'?x.automatic:filter==='manual'?!x.automatic:filter==='high'?(x.priority==='high'||x.priority==='critical'):filter==='performance'?x.code.startsWith('pagespeed:'):filter==='seo'?x.sources.has('Auditoria SEO'):filter==='indexing'?(x.sources.has('Search Console')||x.area.toLowerCase().includes('index')):x.priority===filter));
    if(!visible.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=findings.length?'Nenhum problema corresponde a este filtro.':'Não há achados salvos. Execute as auditorias SEO, Search Console e PageSpeed para preencher a central.';root.append(empty);}
    const displayed=showAllFindings?visible:visible.slice(0,5);
    displayed.forEach((item,index)=>{
      const card=document.createElement('article');card.className='issue';
      // A finding still present in the current report is always pending.
      // Only findings absent from a later complete audit may appear as verified.
      const lifecycleState='pending';
      const correctionTarget=new URL(item.contentType==='page'?'/page-corrections.html':'/professional-audit.html',location.origin);
      correctionTarget.searchParams.set('blogId',blogSelect.value);
      if(item.contentType==='page'){correctionTarget.searchParams.set('pageId',String(item.id));correctionTarget.searchParams.set('pageUrl',item.url);}
      else {correctionTarget.searchParams.set('contentType','article');correctionTarget.searchParams.set('postId',String(item.id));correctionTarget.searchParams.set('postUrl',item.url);}
      if(window.BloggerIssueVisuals){window.BloggerIssueVisuals.mark(card,{id:item.key,state:lifecycleState,label:'Problema pendente: '+item.title,title:item.title,reason:item.reason,action:item.action,url:item.url,correctionUrl:correctionTarget.pathname+correctionTarget.search,correctionLabel:item.contentType==='page'?'Abrir correção individual desta página':'Abrir auditoria e correção deste artigo',area:item.area,priority:item.priority});}
      const head=document.createElement('div');head.className='issue-head';
      const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(item.key);check.setAttribute('aria-label','Selecionar '+item.title);
      check.addEventListener('change',()=>{check.checked?selected.add(item.key):selected.delete(item.key);updateSelected();});
      const content=document.createElement('div');content.style.minWidth='0';
      const title=document.createElement('h3');title.textContent=item.title;content.append(title);
      const priorityLabel=item.priority==='critical'?'Crítica':item.priority==='high'?'Alta':item.priority==='medium'?'Média':'Baixa';
      content.append(badge('Prioridade '+priorityLabel,item.priority==='critical'||item.priority==='high'?'high':item.priority==='low'?'low':''));
      content.append(badge(item.safetyLabel||'Revisão/manual',item.automatic?'safe':item.classification==='blocked'?'high':''));
      content.append(badge(item.area));
      if(item.affectedCount>1)content.append(badge('Mesma causa em '+item.affectedCount+' URLs','high'));
      const url=document.createElement('p');url.className='muted';url.textContent=item.url+' · '+item.contentType+' · '+(item.date?new Date(item.date).toLocaleString('pt-BR'):'');content.append(url);
      const source=document.createElement('p');source.className='muted';source.textContent='Fontes: '+[...item.sources].join(' · ');content.append(source);
      const desc=document.createElement('p');desc.textContent=item.reason;content.append(desc);
      const safetyNote=document.createElement('p');safetyNote.className='muted';safetyNote.textContent='Segurança: '+(item.safetyReason||'Revisão humana necessária.');content.append(safetyNote);
      const recommendation=document.createElement('p');recommendation.textContent='Próxima ação: '+item.action;content.append(recommendation);
      if(item.savingsMs||item.savingsBytes){const impact=document.createElement('p');impact.className='muted';impact.textContent='Economia estimada: '+(item.savingsMs?Math.round(item.savingsMs)+' ms ':'')+(item.savingsBytes?Math.round(item.savingsBytes/1024)+' KB':'');content.append(impact);}
      if(item.evidence.length){const evidence=document.createElement('div');evidence.className='evidence-list';const label=document.createElement('p');label.className='muted';label.textContent='Evidências encontradas no conteúdo sincronizado:';evidence.append(label);item.evidence.slice(0,5).forEach((entry,index)=>{if(entry&&typeof entry==='object'&&entry.snippet){const detail=document.createElement('p');detail.className='muted';detail.textContent=entry.detail||'Trecho identificado';const snippet=document.createElement('pre');snippet.className='evidence-snippet';snippet.textContent=entry.snippet;if(window.BloggerIssueVisuals){window.BloggerIssueVisuals.mark(snippet,{id:item.key+':evidence:'+index,state:lifecycleState,label:'Trecho de evidência pendente de correção e verificação',title:item.title,reason:item.reason,action:item.action,url:item.url,correctionUrl:correctionTarget.pathname+correctionTarget.search,correctionLabel:item.contentType==='page'?'Abrir correção individual desta página':'Abrir auditoria e correção deste artigo',area:item.area,priority:item.priority});}evidence.append(detail,snippet);}else{const detail=document.createElement('p');detail.className='muted';detail.textContent=typeof entry==='string'?entry:entry.detail||entry.source||JSON.stringify(entry);evidence.append(detail);}});content.append(evidence);}
      const guideBox=document.createElement('div');guideBox.className='guide';const strong=document.createElement('strong');strong.textContent='Como resolver profissionalmente';guideBox.append(strong);const list=document.createElement('ol');guide(item).forEach(step=>{const li=document.createElement('li');li.textContent=step;list.append(li)});guideBox.append(list);content.append(guideBox);
      const link=document.createElement('p');const a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Abrir página publicada';link.append(a);content.append(link);
      if(item.contentType==='article'){
        const articleLink=document.createElement('p');const editor=document.createElement('a');
        const target=new URL('/professional-audit.html',location.origin);
        target.searchParams.set('blogId',blogSelect.value);target.searchParams.set('contentType','article');target.searchParams.set('postId',String(item.id));target.searchParams.set('postUrl',item.url);
        editor.href=target.pathname+target.search;editor.textContent='Abrir auditoria profissional e opções de correção deste artigo';
        articleLink.append(editor);content.append(articleLink);
      }else if(item.contentType==='page'){
        const pageLink=document.createElement('p');const editor=document.createElement('a');
        const target=new URL('/page-corrections.html',location.origin);
        target.searchParams.set('blogId',blogSelect.value);target.searchParams.set('pageId',String(item.id));target.searchParams.set('pageUrl',item.url);
        editor.href=target.pathname+target.search;editor.textContent='Abrir correção individual desta página';
        pageLink.append(editor);content.append(pageLink);
      }
      head.append(check,content);card.append(head);root.append(card);
    });
    const activeKeys=new Set(findings.map(item=>item.url+'::'+item.code));
    const resolved=issueStates.filter(entry=>entry.state==='resolved'&&entry.source==='editorial_audit'&&!activeKeys.has(entry.document_url+'::'+entry.issue_code));
    if(resolved.length){
      const heading=document.createElement('h3');heading.textContent='Correções verificadas';root.append(heading);
      resolved.slice(0,showAllResolved?resolved.length:30).forEach(entry=>{
        const card=document.createElement('article');card.className='issue';
        const title=document.createElement('h3');title.textContent='Resolvido e verificado: '+(entry.title||entry.issue_code);card.append(title);
        const url=document.createElement('p');url.className='muted';url.textContent=(entry.document_url||'Documento')+' · '+entry.document_type;card.append(url);
        const state=document.createElement('p');state.textContent=Number(entry.document_pending_count)===0?'Todos os alertas registrados neste documento foram resolvidos na auditoria posterior.':'Este ponto foi resolvido; ainda existem '+entry.document_pending_count+' outro(s) alerta(s) pendente(s) no documento.';card.append(state);
        if(window.BloggerIssueVisuals){window.BloggerIssueVisuals.mark(card,{id:'resolved:'+entry.id,state:'resolved',label:'Correção verificada: '+entry.title,title:entry.title,reason:state.textContent,action:'Execute uma nova auditoria se o conteúdo mudar.',url:entry.document_url});}
        root.append(card);
      });
      if(resolved.length>30&&!showAllResolved){
        const more=document.createElement('button');more.type='button';more.className='secondary';more.textContent='Mostrar todas as '+resolved.length+' correções verificadas';more.addEventListener('click',()=>{showAllResolved=true;render();});root.append(more);
      }
      if(issueStatesTruncated){const note=document.createElement('p');note.className='muted';note.textContent='O histórico contém mais de 5.000 estados; a lista exibida está limitada. Os problemas pendentes continuam disponíveis nos relatórios completos.';root.append(note);}
    }
    updateSelected();
  }
    function updateSelected(){$('selectedCount').textContent=selected.size;$('prepare').disabled=selected.size===0;}
  async function loadReports(){
    $('status').textContent='Carregando o blog ativo e suas fontes de diagnóstico…';
    try{
      const data=await getJson('/api/integrations/corrections/blogs');blogs=data.blogs||[];
      blogSelect.replaceChildren();
      blogs.forEach(blog=>{const option=document.createElement('option');option.value=blog.id;option.textContent=blog.name+' — '+blog.url;blogSelect.append(option)});
      if(!blogs.length){$('status').textContent='Nenhum blog ativo selecionado. Escolha um único blog na Visão geral antes de examinar os conteúdos.';findings=[];renderSummary();render();return;}
      const params=new URLSearchParams(location.search);if(params.get('blogId')&&blogs.some(b=>String(b.id)===params.get('blogId')))blogSelect.value=params.get('blogId');
      await loadSelectedBlog();
    }catch(error){$('status').textContent=error.message;$('status').className='muted warn';}
  }
  async function loadSelectedBlog(){
    if(!blogSelect.value)return;
    $('status').textContent='Reunindo canibalização, auditoria SEO, Search Console, indexação e PageSpeed…';
    try{
      overview=await getJson('/api/integrations/corrections/overview?blogId='+encodeURIComponent(blogSelect.value));
      try{
        const lifecycle=await getJson('/api/blogs/'+encodeURIComponent(blogSelect.value)+'/issues');
        issueStates=Array.isArray(lifecycle.issues)?lifecycle.issues:[];issueStatesTruncated=Boolean(lifecycle.truncated);
      }catch(lifecycleError){issueStates=[];}
      findings=normalizeOverview(overview);selected.clear();renderSummary();render();
      const s=overview.sources||{};
      const sources=[s.cannibalization?'canibalização':'canibalização ainda não executada',s.onPage?'SEO on-page':'SEO on-page ainda não executado',s.recovery?'relatório de indexação':'relatório de indexação ainda não executado',(s.inspections||[]).length+' inspeções Search Console',(s.pageSpeedReports||[]).length+' auditorias PageSpeed'];
      $('status').textContent=findings.length+' problemas consolidados. Fontes: '+sources.join(' · ')+'. Todos os dados são somente leitura nesta etapa.';
      $('status').className='muted';
    }catch(error){$('status').textContent=error.message;$('status').className='muted warn';}
  }
  function selectedItems(){return findings.filter(item=>selected.has(item.key));}
  function preparePlan(){
    const chosen=selectedItems();if(!chosen.length)return;
    $('workPlan').classList.remove('hidden');$('planItems').replaceChildren();
    chosen.forEach(item=>{
      const box=document.createElement('article');box.className='issue';const title=document.createElement('h3');title.textContent=item.title;box.append(title);
      const p=document.createElement('p');p.textContent=item.url+' · '+item.area+' · '+[...item.sources].join(', ');box.append(p);
      const reason=document.createElement('p');reason.textContent=item.reason+' '+item.action;box.append(reason);
      const ol=document.createElement('ol');guide(item).forEach(step=>{const li=document.createElement('li');li.textContent=step;ol.append(li)});box.append(ol);$('planItems').append(box);
    });
    $('workPlan').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function downloadPlan(){
    const chosen=selectedItems();if(!chosen.length)return;
    const lines=['PLANO DE CORREÇÕES — BLOGGER SEO INTELLIGENCE','Blog: '+(blogSelect.selectedOptions[0]?.textContent||''),'Gerado em: '+new Date().toLocaleString('pt-BR'),'','Este plano é orientativo. Nenhuma alteração foi enviada ao Blogger.',''];
    chosen.forEach((item,index)=>{lines.push((index+1)+'. '+item.title,'URL: '+item.url,'Fontes: '+[...item.sources].join(', '),'Prioridade: '+item.priority,'Causa: '+item.reason,'Recomendação: '+item.action,'Passos:');guide(item).forEach((step,n)=>lines.push('  '+(n+1)+'. '+step));lines.push('');});
    const blob=new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='plano-correcoes-blogger.txt';a.click();URL.revokeObjectURL(url);
  }
  $('refresh').addEventListener('click',loadSelectedBlog);blogSelect.addEventListener('change',loadSelectedBlog);filterSelect.addEventListener('change',()=>{showAllFindings=false;render();});
  $('showAllIssues')?.addEventListener('click',()=>{showAllFindings=!showAllFindings;render();});
  $('runCannibalization').addEventListener('click',async()=>{
    if(!blogSelect.value)return;
    const button=$('runCannibalization');button.disabled=true;
    $('status').textContent='Comparando artigos e páginas do único blog ativo. Isso é um sinal de similaridade, não uma confirmação automática de canibalização…';
    try{
      const cookie=document.cookie.split('; ').find(v=>v.startsWith('csrf='));
      const token=cookie?decodeURIComponent(cookie.slice(5)):'';
      const response=await fetch('/api/blogs/'+encodeURIComponent(blogSelect.value)+'/analyze',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':token},body:JSON.stringify({})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.message||result.error||'Não foi possível examinar a canibalização.');
      await loadSelectedBlog();
      $('status').textContent=(result.findings?.length||0)+' pares com sinais para revisão. '+(result.note||'Nenhuma alteração foi feita no Blogger.');
    }catch(error){$('status').textContent=error.message;}finally{button.disabled=false;}
  });
  $('runSeo').addEventListener('click',async()=>{if(!blogSelect.value)return;const button=$('runSeo');button.disabled=true;$('status').textContent='Atualizando o catálogo diretamente do Blogger antes da auditoria…';try{const cookie=document.cookie.split('; ').find(v=>v.startsWith('csrf='));const token=cookie?decodeURIComponent(cookie.slice(5)):'';const syncResponse=await fetch('/api/blogs/'+encodeURIComponent(blogSelect.value)+'/sync',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':token},body:JSON.stringify({})});const syncData=await syncResponse.json().catch(()=>({}));if(!syncResponse.ok)throw new Error(syncData.message||syncData.error||'Falha ao sincronizar o Blogger. Auditoria interrompida.');const syncedBlog=(syncData.results||[]).find(item=>String(item.blog_id)===String(blogSelect.value))||(syncData.results||[])[0];if(!syncedBlog||syncedBlog.status!=='success')throw new Error(syncedBlog?.error||'Sincronização incompleta. Auditoria interrompida para não marcar dados antigos como verificados.');$('status').textContent='Conteúdo publicado atualizado. Executando auditoria SEO…';const response=await fetch('/api/audit/on-page',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':token},body:JSON.stringify({blogId:blogSelect.value})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.message||result.error||'Não foi possível executar a auditoria SEO.');await loadSelectedBlog();$('status').textContent='Auditoria SEO concluída: '+(result.checked||0)+' conteúdos verificados e '+(result.issueCount||0)+' alertas encontrados. '+$('status').textContent;}catch(error){$('status').textContent=error.message;}finally{button.disabled=false;}});
  $('selectVisible').addEventListener('click',()=>{const filter=filterSelect.value;findings.filter(x=>filter==='all'||(filter==='safe'?x.automatic:filter==='manual'?!x.automatic:filter==='high'?(x.priority==='high'||x.priority==='critical'):filter==='performance'?x.code.startsWith('pagespeed:'):filter==='seo'?x.sources.has('Auditoria SEO'):filter==='indexing'?(x.sources.has('Search Console')||x.area.toLowerCase().includes('index')):x.priority===filter)).forEach(x=>selected.add(x.key));render();});
  $('clearSelection').addEventListener('click',()=>{selected.clear();render();});
  $('selectSafe').addEventListener('click',()=>{findings.filter(x=>x.automatic).forEach(x=>selected.add(x.key));render();});
  $('prepare').addEventListener('click',preparePlan);$('downloadPlan').addEventListener('click',downloadPlan);
  loadReports();
})();