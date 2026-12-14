(() => {
 const $=id=>document.getElementById(id);
 const select=$('blogSelect');
 let blogs=[];
 const categories=[
  ['Básico','Título e descrição pública do blog.','basic'],
  ['Privacidade','Visibilidade do blog e permissão para mecanismos de busca.','privacy'],
  ['Publicação','Endereço Blogspot/domínio personalizado e redirecionamento HTTPS.','publishing'],
  ['Permissões','Administradores, autores e leitores autorizados.','permissions'],
  ['Artigos e comentários','Opções de comentários, moderação e interação.','comments'],
  ['E-mail','Publicação por e-mail e notificações.','email'],
  ['Formatação','Idioma, país, fuso horário e formatos de data/hora.','formatting'],
  ['Meta tags','Descrição de pesquisa e metadados do blog.','meta'],
  ['Erros e redirecionamentos','Página 404 personalizada e redirecionamentos permanentes.','redirects'],
  ['Rastreadores e indexação','Robots.txt, tags de cabeçalho e integração com Search Console.','crawlers'],
  ['Monetização','Ads.txt, AdSense e configurações relacionadas a anúncios.','monetization'],
  ['Feed','Conteúdo do feed, URL de redirecionamento e rodapé.','feed']
 ];
 const guidance={
  basic:'Manter título claro e descrição fiel ao propósito editorial do blog.',
  privacy:'Confirmar que o blog deve ser público e encontrável, se essa for a intenção editorial.',
  publishing:'Usar domínio canônico consistente e HTTPS; não alterar domínio ou redirecionamentos sem plano de migração.',
  permissions:'Manter apenas pessoas que realmente precisam de acesso e revisar convites pendentes.',
  comments:'Definir moderação compatível com o público e prevenir spam sem bloquear participação legítima.',
  email:'Revisar endereços de notificação e publicação; não exibir nem armazenar endereços nesta tela.',
  formatting:'Usar fuso horário coerente com a operação editorial e idioma adequado ao público.',
  meta:'Ativar e escrever descrição de pesquisa única, quando disponível e adequada ao blog.',
  redirects:'Criar redirecionamentos apenas para URLs antigas com destino equivalente e confirmado.',
  crawlers:'Não substituir robots.txt ou cabeçalhos sem auditoria técnica e validação de indexação.',
  monetization:'Preservar scripts e anúncios existentes; validar ads.txt e políticas antes de qualquer mudança.',
  feed:'Evitar desativar feeds ou truncar conteúdo sem avaliar integrações e distribuição.'
 };
 function inferProfile(blog){
  const text=(blog.name+' '+blog.description+' '+blog.url).toLowerCase();
  if(text.includes('smart travel finance')||(/travel/.test(text)&&/finance|money/.test(text)))return {
   name:'Finanças e viagens',
   basis:'Sugerido pelo nome e pela descrição disponíveis na conta; ainda precisa ser validado com o catálogo de artigos.',
   advice:'Priorizar idioma e país coerentes com o público viajante, clareza sobre custos/câmbio e descrições específicas para conteúdo financeiro de viagem.'
  };
  if(text.includes('stateside money')||(/united states|usa| u\.s\.|american/.test(text)&&/finance|money/.test(text)))return {
   name:'Finanças para público dos Estados Unidos',
   basis:'Sugerido pelo nome e pela descrição disponíveis na conta; ainda precisa ser validado com o catálogo de artigos.',
   advice:'Priorizar inglês dos EUA, referências geográficas e monetárias consistentes e transparência em conteúdo financeiro voltado ao consumidor americano.'
  };
  return {
   name:'Perfil editorial a confirmar',
   basis:'O nome/descrição da conta não são suficientes para classificar este blog com segurança.',
   advice:'A recomendação específica será definida após inventariar títulos, categorias, idioma, público e temas dos artigos; não serão aplicados padrões genéricos.'
  };
 }
 function renderCategories(blog){
  const grid=$('settingsGrid');grid.replaceChildren();
  categories.forEach(([name,description,key])=>{
   const card=document.createElement('article');card.className='setting';
   const h=document.createElement('h3');h.textContent=name;card.append(h);
   const badge=document.createElement('span');badge.className='badge '+(['basic','formatting'].includes(key)?'info':'');badge.textContent=['basic','formatting'].includes(key)?'Parcialmente verificado':'Não verificado pela API';card.append(badge);
   const p=document.createElement('p');p.textContent=description;card.append(p);
   const note=document.createElement('p');
   if(key==='basic')note.textContent='Verificado: título, descrição e endereço do blog.';
   else if(key==='formatting')note.textContent='Verificado parcialmente: idioma e país. Fuso horário e formatos de data não são expostos pela API.';
   else note.textContent='Estado atual: indisponível pela API oficial. Confira no painel Blogger antes de decidir.';
   card.append(note);
   const rec=document.createElement('p');rec.textContent='Orientação: '+guidance[key];card.append(rec);
   const prompt='Estou configurando o blog "'+(blog.name||'Blog')+'" ('+(blog.url||'endereço não informado')+'). Preciso de ajuda específica na área "'+name+'". Contexto: '+description+' Orientação inicial da plataforma: '+guidance[key]+'. Explique em português, passo a passo e para um tablet Android, como conferir essa configuração no Blogger. Não invente estados, IDs, registros DNS ou valores que não foram fornecidos. Diferencie o que é seguro conferir do que exige confirmação antes de alterar. Se faltarem dados, faça uma pergunta objetiva.';
   const help=document.createElement('button');help.type='button';help.className='secondary';help.textContent='Copiar prompt desta configuração para ChatGPT';
   help.addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText(prompt);help.textContent='Prompt copiado';}
    catch{const field=document.createElement('textarea');field.value=prompt;field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();const ok=document.execCommand('copy');field.remove();help.textContent=ok?'Prompt copiado':'Não foi possível copiar; tente novamente';}
   });
   const chat=document.createElement('a');chat.href='https://chatgpt.com/';chat.target='_blank';chat.rel='noopener noreferrer';chat.textContent='Abrir ChatGPT';
   card.append(help,document.createTextNode(' '),chat);
   const link=document.createElement('a');link.href='https://www.blogger.com/';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Conferir no Blogger';card.append(link);
   grid.append(card);
  });
 }
 function render(blog){
  $('profileCard').classList.remove('hidden');
  $('blogName').textContent=blog.name||'Blog sem título';
  $('blogUrl').textContent=blog.url||'Endereço não informado';
  $('facts').replaceChildren();
  const facts=[
   ['Descrição',blog.description||'Sem descrição informada'],
   ['Idioma',blog.locale?.language||'Não informado'],
   ['País/região',blog.locale?.country||'Não informado'],
   ['Artigos',blog.postsCount??'Não informado'],
   ['Páginas',blog.pagesCount??'Não informado'],
   ['Última atualização',blog.updated?new Date(blog.updated).toLocaleString('pt-BR'):'Não informada']
  ];
  facts.forEach(([label,value])=>{const box=document.createElement('div');box.className='stat';const strong=document.createElement('strong');strong.textContent=value;const small=document.createElement('span');small.className='muted';small.textContent=label;box.append(strong,small);$('facts').append(box);});
  const profile=inferProfile(blog);$('profileText').textContent='Classificação preliminar: '+profile.name+'. '+profile.basis;$('profileAdvice').textContent='Prioridade editorial sugerida: '+profile.advice;
  $('openBlogger').href='https://www.blogger.com/';
  renderCategories(blog);
 }
 async function request(url){
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.message||data.error||'Falha ao consultar o Blogger.');
  return data;
 }
 async function load(){
  $('status').textContent='Consultando a conta Blogger…';
  try{
   const data=await request('/api/integrations/corrections/blogs');
   blogs=Array.isArray(data.blogs)?data.blogs:[];
   select.replaceChildren();
   if(!blogs.length){select.disabled=true;$('status').textContent='Nenhum blog ativo selecionado. Volte à Visão geral e escolha um único blog antes de consultar as configurações originais.';return;}
   const activeId=String(data.selectedBlogId||blogs[0].id);
   const blog=blogs.find(item=>String(item.id)===activeId)||blogs[0];
   const option=document.createElement('option');option.value=blog.id;option.textContent=(blog.name||'Blog')+' — '+(blog.url||'');select.append(option);
   select.value=String(blog.id);select.disabled=true;
   const requested=new URLSearchParams(location.search).get('blogId');
   if(requested&&requested!==String(blog.id))$('status').textContent='O blog solicitado não é o blog ativo. Exibindo somente o blog selecionado na Visão geral.';
   await loadSelected();
  }catch(error){$('status').textContent=error.message;}
 }
 async function loadSelected(){
  if(!select.value)return;
  $('status').textContent='Lendo informações oficiais do blog, sem alterar configurações…';
  try{
   const data=await request('/api/integrations/blogger/settings?blogId='+encodeURIComponent(select.value));
   render(data.blog);
   $('status').textContent='Informações básicas atualizadas. Categorias marcadas como não verificadas precisam ser conferidas no painel oficial.';
  }catch(error){$('status').textContent=error.message;$('profileCard').classList.add('hidden');}
 }
 const domainGuideSteps=[...document.querySelectorAll('#domainGuideSteps > .setting')];
 let domainGuideIndex=0;
 const domainGuidePrevious=$('domainGuidePrevious');
 const domainGuideNext=$('domainGuideNext');
 const domainGuideStepStatus=$('domainGuideStepStatus');
 const renderDomainGuideStep=()=>{
  domainGuideSteps.forEach((step,index)=>{step.hidden=index!==domainGuideIndex;});
  if(domainGuidePrevious)domainGuidePrevious.disabled=domainGuideIndex===0;
  if(domainGuideNext)domainGuideNext.disabled=domainGuideIndex===domainGuideSteps.length-1;
  if(domainGuideStepStatus)domainGuideStepStatus.textContent='Etapa '+(domainGuideIndex+1)+' de '+domainGuideSteps.length;
 };
 domainGuidePrevious?.addEventListener('click',()=>{domainGuideIndex=Math.max(0,domainGuideIndex-1);renderDomainGuideStep();});
 domainGuideNext?.addEventListener('click',()=>{domainGuideIndex=Math.min(domainGuideSteps.length-1,domainGuideIndex+1);renderDomainGuideStep();});
 renderDomainGuideStep();
 select.addEventListener('change',loadSelected);$('refresh').addEventListener('click',loadSelected);load();
})();