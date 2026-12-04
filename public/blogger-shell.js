(() => {
  const start = () => {
    if (document.querySelector('.bc-shell')) return;
    const content = document.querySelector('main.wrap') ||
      document.querySelector('div.container') ||
      document.querySelector('body > main');
    if (!content) return;
    const items = [
      {href:'/#painel',label:'Visão geral',icon:'▦',id:'painel'},
      {href:'/#conteudo',label:'Artigos',icon:'▤',id:'conteudo'},
      {href:'/#paginas',label:'Páginas',icon:'▧',id:'paginas'},
      {href:'/#estrutura',label:'Tema e esquema',icon:'▤',id:'estrutura'},
      {href:'/#configuracoes',label:'Configurações',icon:'⚙',id:'configuracoes'},
      {href:'/#dominio',label:'Domínio',icon:'↗',id:'dominio'},
      {href:'/#adsense',label:'AdSense',icon:'◉',id:'adsense'},
      {href:'/#seo',label:'SEO e canibalização',icon:'◎',id:'seo'}
    ];
    if(!content.id)content.id='bc-main-content';
    if(!content.hasAttribute('tabindex'))content.setAttribute('tabindex','-1');
    if(!content.hasAttribute('aria-label'))content.setAttribute('aria-label','Conteúdo principal do Blogger Intelligence');
    const shell=document.createElement('div');
    shell.className='bc-shell';
    const sidebar=document.createElement('aside');
    sidebar.className='bc-sidebar';
    sidebar.id='bc-sidebar';
    sidebar.setAttribute('aria-label','Menu principal');
    sidebar.innerHTML='<div class="bc-brand"><span class="bc-brand-mark" aria-hidden="true">B</span><span>Blogger<br>Intelligence</span></div><div class="bc-caption">Seu espaço de trabalho</div><nav class="bc-nav" aria-label="Navegação principal">'+
      items.slice(0,5).map(item=>'<a href="'+item.href+'" data-section="'+item.id+'"><span class="bc-nav-icon" aria-hidden="true">'+item.icon+'</span><span>'+item.label+'</span></a>').join('')+
      '<div class="bc-nav-group" aria-label="Mais configurações"><div class="bc-nav-subcaption">Configurações adicionais</div>'+items.slice(5).map(item=>'<a class="bc-nav-subitem" href="'+item.href+'" data-section="'+item.id+'"><span class="bc-nav-icon" aria-hidden="true">'+item.icon+'</span><span>'+item.label+'</span></a>').join('')+'</div>'+
      '</nav><div class="bc-sidebar-note">Seu blog mantém a aparência original. A inteligência analisa os dados disponíveis e apresenta alertas discretos. Nenhuma alteração é aplicada sem sua aprovação.</div>';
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
      if(['dominio','adsense','seo'].includes(active.id)){
        const settingsLink=sidebar.querySelector('[data-section="configuracoes"]');
        if(settingsLink)settingsLink.setAttribute('aria-current','location');
      }
      const heading=top.querySelector('.bc-context');
      if(heading){heading.innerHTML='';const strong=document.createElement('strong');strong.textContent=active.label;heading.append(strong);}
      const announcement='Área atual: '+active.label;
      if(announcement!==lastAnnouncedSection){live.textContent=announcement;lastAnnouncedSection=announcement;}
      menu.setAttribute('aria-label',shell.classList.contains('bc-menu-open')?'Fechar menu':'Abrir menu');
    };
    sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
      link.addEventListener('click',()=>{if(isMobile())closeMenu({restoreFocus:false});});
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