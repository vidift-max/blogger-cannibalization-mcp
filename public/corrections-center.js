(() => {
  const $ = id => document.getElementById(id);
  const blogSelect = $('blogSelect'), filterSelect = $('filterSelect');
  let findings = [], selected = new Set(), blogs = [];
  const safeText = value => String(value ?? '');
  function csrfToken(){const item=document.cookie.split('; ').find(v=>v.startsWith('csrf='));return item?decodeURIComponent(item.slice(5)):'';}
  async function getJson(url){const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.message||data.error||'Falha ao consultar relatórios.');return data;}
  function normalize(reportRow){
    let report=reportRow.report||{};if(typeof report==='string'){try{report=JSON.parse(report)}catch{report={}}}
    const plan=report.remediationPlan||{actions:[]};
    return (plan.actions||[]).map(action=>({
      key:[reportRow.url,action.id].join('::'),url:reportRow.url,strategy:reportRow.strategy,
      date:reportRow.created_at,id:action.id,title:action.title||action.id,area:action.area||'Revisão técnica',
      priority:action.priority||'low',risk:action.risk||'unknown',targetScope:action.targetScope||'manual_triage_required',
      action:action.action||'Investigar o problema antes de alterar o conteúdo.',reason:action.reason||'Não há instrução adicional.',
      evidence:Array.isArray(action.evidence)?action.evidence:[],automatic:action.automaticExecutionAllowed===true,
      score:action.score,savingsMs:action.savingsMs,savingsBytes:action.savingsBytes
    }));
  }
  function guide(item){
    const steps=['Abra o artigo ou a página no Blogger e entre no modo de edição correspondente.'];
    if(item.risk==='third_party_review'||item.id.includes('javascript')||item.id.includes('third-party')) {
      steps.push('No Tema ou na área onde o gadget/script foi instalado, identifique o fornecedor e a finalidade do recurso.');
      steps.push('Não remova anúncios, AdSense, Analytics, consentimento ou widgets essenciais. Teste primeiro em uma cópia/tema de teste.');
    } else if(item.id.includes('image')||item.area==='Imagens'||item.area==='Layout') {
      steps.push('Localize a imagem indicada no diagnóstico e confirme se é a imagem principal ou aparece abaixo da primeira tela.');
      steps.push('Preserve a URL e o texto alternativo. Só ajuste dimensões ou carregamento depois de conferir a proporção e a aparência no celular.');
    } else if(item.area==='CSS'||item.area==='Fontes'||item.area==='CSS e JavaScript') {
      steps.push('Acesse Tema → Editar HTML e faça uma cópia de segurança do tema antes de qualquer edição.');
      steps.push('Localize o recurso apontado e altere somente o trecho identificado; não remova regras ou scripts sem testar todas as páginas e dispositivos.');
    } else {
      steps.push('Confira a evidência e a causa no diagnóstico antes de escolher a alteração.');
      steps.push('Se a correção envolver título, texto, URL, redirecionamento ou estrutura do tema, prepare uma proposta e revise a prévia antes de publicar.');
    }
    steps.push('Salve primeiro uma cópia/backup, confira a prévia e teste a página no celular e no computador.');
    steps.push('Depois da correção, execute novamente a análise PageSpeed para comparar o resultado.');
    return steps;
  }
  function badge(text,cls=''){const el=document.createElement('span');el.className='badge '+cls;el.textContent=text;return el;}
  function renderSummary(){
    const total=findings.length, auto=findings.filter(x=>x.automatic).length;
    const high=findings.filter(x=>x.priority==='high').length, manual=total-auto;
    $('summary').replaceChildren();
    [['Problemas encontrados',total],['Prioridade alta',high],['Automáticos seguros',auto],['Revisão/manual',manual]].forEach(([label,value])=>{
      const box=document.createElement('div');box.className='metric';const strong=document.createElement('strong');strong.textContent=value;const small=document.createElement('span');small.textContent=label;box.append(strong,small);$('summary').append(box);
    });
  }
  function render(){
    const root=$('issues');root.replaceChildren();
    const filter=filterSelect.value;
    const visible=findings.filter(x=>filter==='all'||(filter==='safe'?x.automatic:filter==='manual'?!x.automatic:x.priority===filter));
    if(!visible.length){const empty=document.createElement('div');empty.className='empty';empty.textContent=findings.length?'Nenhum problema corresponde a este filtro.':'Nenhum problema encontrado nos relatórios salvos. Execute ou atualize uma auditoria na Central de Desempenho.';root.append(empty);}
    visible.forEach(item=>{
      const card=document.createElement('article');card.className='issue';
      const head=document.createElement('div');head.className='issue-head';
      const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(item.key);check.disabled=item.automatic===false&&item.risk==='unknown' ? false : false;
      check.setAttribute('aria-label','Selecionar '+item.title);check.addEventListener('change',()=>{check.checked?selected.add(item.key):selected.delete(item.key);updateSelected();});
      const content=document.createElement('div');content.style.minWidth='0';
      const title=document.createElement('h3');title.textContent=item.title;content.append(title);
      content.append(badge(item.priority==='high'?'Prioridade alta':item.priority==='medium'?'Prioridade média':'Prioridade baixa',item.priority));
      content.append(badge(item.automatic?'Automática segura':'Revisão/manual',item.automatic?'safe':''));
      content.append(badge(item.area));
      const url=document.createElement('p');url.className='muted';url.textContent=item.url+' · '+(item.strategy==='mobile'?'Celular':'Computador')+' · '+(item.date?new Date(item.date).toLocaleString('pt-BR'):'');content.append(url);
      const desc=document.createElement('p');desc.textContent=item.reason;content.append(desc);
      const recommendation=document.createElement('p');recommendation.textContent='Recomendação: '+item.action;content.append(recommendation);
      if(item.savingsMs||item.savingsBytes){const impact=document.createElement('p');impact.className='muted';impact.textContent='Economia estimada pelo Lighthouse: '+(item.savingsMs?Math.round(item.savingsMs)+' ms ':'')+(item.savingsBytes?Math.round(item.savingsBytes/1024)+' KB':'');content.append(impact);}
      const guideBox=document.createElement('div');guideBox.className='guide';const strong=document.createElement('strong');strong.textContent='Como resolver profissionalmente';guideBox.append(strong);const list=document.createElement('ol');guide(item).forEach(step=>{const li=document.createElement('li');li.textContent=step;list.append(li)});guideBox.append(list);content.append(guideBox);
      const link=document.createElement('p');const a=document.createElement('a');a.href=item.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Abrir página publicada';link.append(a);content.append(link);
      head.append(check,content);card.append(head);root.append(card);
    });
    updateSelected();
  }
  function updateSelected(){$('selectedCount').textContent=selected.size;$('prepare').disabled=selected.size===0;}
  async function loadReports(){
    $('status').textContent='Carregando blogs e relatórios PageSpeed salvos…';
    try{
      const data=await getJson('/api/integrations/pagespeed/blogs');blogs=data.blogs||[];
      blogSelect.replaceChildren();
      blogs.forEach(blog=>{const option=document.createElement('option');option.value=blog.id;option.textContent=blog.name+' — '+blog.url;blogSelect.append(option)});
      if(!blogs.length){$('status').textContent='Nenhum blog-piloto disponível para esta central.';findings=[];renderSummary();render();return;}
      const params=new URLSearchParams(location.search);if(params.get('blogId')&&blogs.some(b=>String(b.id)===params.get('blogId')))blogSelect.value=params.get('blogId');
      await loadSelectedBlog();
    }catch(error){$('status').textContent=error.message;$('status').className='muted warn';}
  }
  async function loadSelectedBlog(){
    if(!blogSelect.value)return;
    $('status').textContent='Consultando os últimos diagnósticos…';
    try{
      const data=await getJson('/api/integrations/pagespeed/latest?blogId='+encodeURIComponent(blogSelect.value));
      const grouped=new Map();
      (data.reports||[]).forEach(row=>normalize(row).forEach(item=>{
        const existing=grouped.get(item.key);
        if(existing){existing.strategies.add(item.strategy);if(item.date>existing.date)existing.date=item.date;}
        else grouped.set(item.key,{...item,strategies:new Set([item.strategy])});
      }));
      findings=[...grouped.values()].map(item=>({...item,strategy:[...item.strategies].join(', ')}));
      selected.clear();renderSummary();render();
      $('status').textContent=(data.reports||[]).length+' relatórios consultados. '+findings.length+' recomendações organizadas. Os resultados dependem das auditorias já executadas.';
      $('status').className='muted';
    }catch(error){$('status').textContent=error.message;$('status').className='muted warn';}
  }
  function selectedItems(){return findings.filter(item=>selected.has(item.key));}
  function preparePlan(){
    const chosen=selectedItems();if(!chosen.length)return;
    $('workPlan').classList.remove('hidden');$('planItems').replaceChildren();
    chosen.forEach(item=>{
      const box=document.createElement('article');box.className='issue';const title=document.createElement('h3');title.textContent=item.title;box.append(title);
      const p=document.createElement('p');p.textContent=item.url+' · '+item.area+' · '+(item.automatic?'Automática segura':'Revisão/manual');box.append(p);
      const reason=document.createElement('p');reason.textContent=item.reason+' '+item.action;box.append(reason);
      const ol=document.createElement('ol');guide(item).forEach(step=>{const li=document.createElement('li');li.textContent=step;ol.append(li)});box.append(ol);$('planItems').append(box);
    });
    $('workPlan').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function downloadPlan(){
    const chosen=selectedItems();if(!chosen.length)return;
    const text=['PLANO DE CORREÇÕES — BLOGGER SEO INTELLIGENCE','Blog: '+(blogSelect.selectedOptions[0]?.textContent||''),'Gerado em: '+new Date().toLocaleString('pt-BR'),'','IMPORTANTE: este documento é um guia. Nenhuma alteração foi enviada ao Blogger.',''];
    chosen.forEach((item,index)=>{text.push((index+1)+'. '+item.title,'URL: '+item.url,'Área: '+item.area,'Risco: '+item.risk,'Causa: '+item.reason,'Recomendação: '+item.action,'Passos:');guide(item).forEach((step,n)=>text.push('  '+(n+1)+'. '+step));text.push('');});
    const blob=new Blob([text.join('\n')],{type:'text/plain;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='plano-correcoes-blogger.txt';a.click();URL.revokeObjectURL(url);
  }
  $('refresh').addEventListener('click',loadSelectedBlog);blogSelect.addEventListener('change',loadSelectedBlog);filterSelect.addEventListener('change',render);
  $('selectSafe').addEventListener('click',()=>{findings.filter(x=>x.automatic).forEach(x=>selected.add(x.key));render();});
  $('prepare').addEventListener('click',preparePlan);$('downloadPlan').addEventListener('click',downloadPlan);
  loadReports();
})();