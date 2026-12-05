(() => {
  const start = () => {
    if (document.querySelector('.bc-shell')) return;
    const content = document.querySelector('main.wrap') ||
      document.querySelector('div.container') ||
      document.querySelector('body > main');
    if (!content) return;
    const items = [
      {href:'/#painel',label:'Visão geral',icon:'▦',id:'painel',group:'main'},
      {href:'/#conteudo',label:'Postagens',icon:'▤',id:'conteudo',group:'main'},
      {href:'/#estatisticas',label:'Estatísticas',icon:'▥',id:'estatisticas',group:'main'},
      {href:'/#comentarios',label:'Comentários',icon:'▧',id:'comentarios',group:'main'},
      {href:'/#ganhos',label:'Ganhos',icon:'◉',id:'ganhos',group:'main'},
      {href:'/#paginas',label:'Páginas',icon:'▧',id:'paginas',group:'main'},
      {href:'/#layout',label:'Layout',icon:'▤',id:'layout',group:'main'},
      {href:'/#tema',label:'Tema',icon:'▣',id:'tema',group:'main'},
      {href:'/#configuracoes',label:'Configurações',icon:'⚙',id:'configuracoes',group:'main'},
      {href:'/#lista-leitura',label:'Lista de leitura',icon:'▥',id:'lista-leitura',group:'main'},
      {href:'https://www.blogger.com',label:'Ver blog',icon:'↗',id:'view-blog',group:'main',external:true},
      {href:'https://www.blogger.com',label:'Nova postagem',icon:'＋',id:'new-post',group:'action',external:true},
      {href:'/#dominio',label:'Domínio',icon:'↗',id:'dominio',group:'settings'},
      {href:'/#adsense',label:'AdSense',icon:'◉',id:'adsense',group:'settings'},
      {href:'/#seo',label:'SEO e canibalização',icon:'◎',id:'seo',group:'settings'}
    ];
    const panelDescriptions = {
      estatisticas:'O painel ainda não recebe métricas de visualizações, origem de tráfego ou desempenho pela integração atual. Nenhum número será inventado.',
      comentarios:'A leitura e a moderação de comentários ainda não estão conectadas nesta aplicação. Use o painel oficial do Blogger para consultar e moderar comentários.',
      ganhos:'Os dados de ganhos e a integração com AdSense não estão disponíveis nesta conexão. Esta área não estima nem exibe receita fictícia.',
      layout:'A API atual não fornece a estrutura completa de layout e gadgets. Esta área orienta a inspeção manual no Blogger, sem afirmar que o layout foi lido.',
      tema:'O HTML e as opções completas do tema não estão disponíveis pela integração atual. Nenhum tema será alterado por esta tela.',
      'lista-leitura':'A Lista de leitura pertence à experiência do Blogger/Google e ainda não está integrada ao catálogo desta aplicação.'
    };
    Object.keys(panelDescriptions).forEach(id => {
      if(document.getElementById(id)) return;
      const panel=document.createElement('section');
      panel.id=id;
      panel.className='bi-panel';
      panel.setAttribute('role','tabpanel');
      panel.tabIndex=-1;
      panel.hidden=true;
      const card=document.createElement('div');
      card.className='bi-card';
      const heading=document.createElement('h2');
      heading.id=id+'-heading';
      heading.textContent=items.find(item=>item.id===id).label;
      panel.setAttribute('aria-labelledby',heading.id);
      const description=document.createElement('p');
      description.className='bi-muted';
      description.textContent=panelDescriptions[id];
      const note=document.createElement('div');
      note.className='bi-note';
      note.textContent='Disponibilidade: não integrada nesta versão. A aplicação mostrará dados reais somente quando a fonte e a autorização estiverem implementadas.';
      const link=document.createElement('a');
      link.className='bi-btn secondary';
      link.href='https://www.blogger.com';
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.textContent='Abrir Blogger';
      card.append(heading,description,note,link);
      panel.append(card);
      const app=document.getElementById('app');
      if(app) app.append(panel);
    });
    if(!content.id)content.id='bc-main-content';
    if(!content.hasAttribute('tabindex'))content.setAttribute('tabindex','-1');
    if(!content.hasAttribute('aria-label'))content.setAttribute('aria-label','Conteúdo principal do Blogger Intelligence');
    const shell=document.createElement('div');
    shell.className='bc-shell';
    const sidebar=document.createElement('aside');
    sidebar.className='bc-sidebar';
    sidebar.id='bc-sidebar';
    sidebar.setAttribute('aria-label','Menu principal');
    const navLink = item => '<a'+(item.group==='settings'?' class="bc-nav-subitem"':'')+(item.group==='action'?' class="bc-nav-primary"':'')+' href="'+item.href+'" data-section="'+item.id+'"'+(item.external?' target="_blank" rel="noopener noreferrer"':'')+'><span class="bc-nav-icon" aria-hidden="true">'+item.icon+'</span><span>'+item.label+'</span></a>';
    sidebar.innerHTML='<div class="bc-brand"><span class="bc-brand-mark" aria-hidden="true">B</span><span>Blogger<br>Intelligence</span></div><div class="bc-caption">Seu espaço de trabalho</div><nav class="bc-nav" aria-label="Navegação principal">'+
      items.filter(item=>item.group==='action').map(navLink).join('')+
      items.filter(item=>item.group==='main').map(navLink).join('')+
      '<div class="bc-nav-group" aria-label="Ferramentas adicionais"><div class="bc-nav-subcaption">Ferramentas adicionais</div>'+items.filter(item=>item.group==='settings').map(navLink).join('')+'</div>'+
      '</nav><div class="bc-sidebar-note">Estrutura inspirada no Blogger. Recursos não integrados são identificados claramente; nenhuma alteração é aplicada sem sua aprovação.</div>';
    const workspace=document.createElement('div');
    workspace.className='bc-workspace';
    const top=document.createElement('div');
    top.className='bc-topbar';
    top.innerHTML='<button class="bc-menu" type="button" aria-label="Abrir menu" aria-expanded="false" aria-controls="bc-sidebar">☰</button><div class="bc-context"><strong>Central inteligente</strong><br>Assistente do Blogger</div><div class="bc-context">Somente leitura até sua aprovação</div>';
    const area=document.createElement('div');
    area.className='bc-content';
    content.parentNode.insertBefore(shell,content);
    shell.append(sidebar,workspace);
    workspace.append(top,area);
    area.append(content);
    const skip=document.createElement('a');
    skip.className='bc-skip-link';
    skip.href='#'+content.id;
    skip.textContent='Pular para o conteúdo principal';
    workspace.insertBefore(skip,top);
    skip.addEventListener('click',event=>{event.preventDefault();content.focus();});
    const live=document.createElement('div');
    live.className='bc-live';
    live.setAttribute('role','status');
    live.setAttribute('aria-live','polite');
    live.setAttribute('aria-atomic','true');
    live.setAttribute('aria-relevant','additions text');
    live.id='bc-navigation-status';
    workspace.append(live);
    const menu=top.querySelector('.bc-menu');
    const backdrop=document.createElement('button');
    backdrop.className='bc-backdrop';
    backdrop.type='button';
    backdrop.setAttribute('aria-label','Fechar menu');
    backdrop.hidden=true;
    shell.append(backdrop);
    let previousBodyOverflow='';
    const mobileQuery=typeof window.matchMedia==='function'?window.matchMedia('(max-width: 1024px)'):null;
    const isMobile=()=>mobileQuery?mobileQuery.matches:window.innerWidth<=1024;
    const closeMenu=({restoreFocus=true}={})=>{
      shell.classList.remove('bc-menu-open');
      menu.setAttribute('aria-expanded','false');
      menu.setAttribute('aria-label','Abrir menu');
      backdrop.hidden=true;
      sidebar.inert=isMobile();
    sidebar.setAttribute('aria-hidden',String(isMobile()));
      document.body.style.overflow=previousBodyOverflow;
      if(restoreFocus && isMobile())menu.focus();
    };
    const openMenu=()=>{
      previousBodyOverflow=document.body.style.overflow;
      shell.classList.add('bc-menu-open');
      menu.setAttribute('aria-expanded','true');
      menu.setAttribute('aria-label','Fechar menu');
      backdrop.hidden=false;
      sidebar.inert=false;
      sidebar.setAttribute('aria-hidden','false');
      document.body.style.overflow='hidden';
      const firstLink=sidebar.querySelector('.bc-nav a');
      if(firstLink)firstLink.focus();
    };
    sidebar.inert=isMobile();
    menu.addEventListener('click',()=>{
      if(shell.classList.contains('bc-menu-open'))closeMenu();
      else openMenu();
    });
    backdrop.addEventListener('click',()=>closeMenu());
    let lastAnnouncedSection='';
    const markActive=()=>{
      const hash=location.hash.replace('#','')||'painel';
      const active=items.find(item=>item.id===hash)||items[0];
      sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
        if(link.dataset.section===active.id) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
      });
      if(active.group==='settings'){
        const settingsLink=sidebar.querySelector('[data-section="configuracoes"]');
        if(settingsLink)settingsLink.setAttribute('aria-current','location');
      }
      const heading=top.querySelector('.bc-context');
      if(heading){heading.innerHTML='';const strong=document.createElement('strong');strong.textContent=active.label;heading.append(strong);}
      const pageTitle=document.getElementById('pageTitle');
      if(pageTitle && active.id!=='view-blog' && active.id!=='new-post')pageTitle.textContent=active.label;
      const announcement='Área atual: '+active.label;
      if(announcement!==lastAnnouncedSection){live.textContent=announcement;lastAnnouncedSection=announcement;}
      menu.setAttribute('aria-label',shell.classList.contains('bc-menu-open')?'Fechar menu':'Abrir menu');
    };
    sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
      link.addEventListener('click',event=>{
        if(link.dataset.section==='view-blog'){
          const selected=document.getElementById('blogSelect');
          const id=selected&&selected.value;
          const blogButton=id&&Array.from(document.querySelectorAll('.choose-blog')).find(button=>button.dataset.id===String(id));
          const urlNode=blogButton&&blogButton.closest('.bi-blog')&&blogButton.closest('.bi-blog').querySelector('.bi-muted');
          const url=urlNode&&urlNode.textContent.trim();
          try{
            const parsed=new URL(url);
            if(parsed.protocol==='http:'||parsed.protocol==='https:')link.href=parsed.href;
            else throw new Error('URL inválida');
          }catch(error){event.preventDefault();if(live)live.textContent='O endereço público deste blog ainda não está disponível.';}
        }else if(link.dataset.section==='new-post'){
          const id=document.getElementById('blogSelect')?.value;
          if(id)link.href='https://www.blogger.com/blog/posts/'+encodeURIComponent(id);
          else{event.preventDefault();if(live)live.textContent='Selecione um blog antes de abrir o painel para criar uma postagem.';}
        }
        if(isMobile())closeMenu({restoreFocus:false});
      });
    });
    window.addEventListener('hashchange',markActive);
    window.addEventListener('pageshow',()=>{if(shell.classList.contains('bc-menu-open'))closeMenu({restoreFocus:false});markActive();});
    window.addEventListener('pagehide',()=>{if(shell.classList.contains('bc-menu-open'))closeMenu({restoreFocus:false});});
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&shell.classList.contains('bc-menu-open'))closeMenu({restoreFocus:false});});
    window.addEventListener('popstate',markActive);
    window.addEventListener('bc:panelchange',markActive);
    document.addEventListener('click',event=>{
      if(isMobile() && shell.classList.contains('bc-menu-open') &&
        !sidebar.contains(event.target) && !menu.contains(event.target))closeMenu({restoreFocus:false});
    });
    document.addEventListener('focusin',event=>{
      if(!isMobile() || !shell.classList.contains('bc-menu-open'))return;
      if(!sidebar.contains(event.target) && event.target!==menu){
        const firstLink=sidebar.querySelector('.bc-nav a');
        if(firstLink)firstLink.focus();
      }
    });
    document.addEventListener('keydown',event=>{
      if(!isMobile() || !shell.classList.contains('bc-menu-open'))return;
      if(event.key==='Escape'){event.preventDefault();closeMenu();return;}
      if(event.key==='Tab'){
        const links=[...sidebar.querySelectorAll('.bc-nav a')];
        if(!links.length)return;
        const first=links[0],last=links[links.length-1];
        if(event.shiftKey && (document.activeElement===first || !sidebar.contains(document.activeElement))){
          event.preventDefault();last.focus();
        }else if(!event.shiftKey && document.activeElement===last){
          event.preventDefault();first.focus();
        }
      }
    });
    const handleViewportChange=()=>{
      if(!isMobile()){
        if(shell.classList.contains('bc-menu-open'))closeMenu({restoreFocus:false});
        sidebar.inert=false;
        sidebar.setAttribute('aria-hidden','false');
      }else if(!shell.classList.contains('bc-menu-open')){
        sidebar.inert=true;
        sidebar.setAttribute('aria-hidden','true');
      }
    };
    if(mobileQuery && typeof mobileQuery.addEventListener==='function')mobileQuery.addEventListener('change',handleViewportChange);
    else if(mobileQuery && typeof mobileQuery.addListener==='function')mobileQuery.addListener(handleViewportChange);
    window.addEventListener('resize',handleViewportChange);
    markActive();
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();