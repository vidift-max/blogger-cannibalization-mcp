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
    const shell=document.createElement('div');
    shell.className='bc-shell';
    const sidebar=document.createElement('aside');
    sidebar.className='bc-sidebar';
    sidebar.id='bc-sidebar';
    sidebar.setAttribute('aria-label','Menu principal');
    sidebar.innerHTML='<div class="bc-brand"><span class="bc-brand-mark">B</span><span>Blogger<br>Intelligence</span></div><div class="bc-caption">Seu espaço de trabalho</div><nav class="bc-nav" aria-label="Navegação principal">'+
      items.map(item=>'<a href="'+item.href+'" data-section="'+item.id+'"><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span></a>').join('')+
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
    const menu=top.querySelector('.bc-menu');
    const closeMenu=()=>{
      shell.classList.remove('bc-menu-open');
      menu.setAttribute('aria-expanded','false');
      menu.setAttribute('aria-label','Abrir menu');
    };
    menu.addEventListener('click',()=>{
      const open=shell.classList.contains('bc-menu-open');
      if(open){closeMenu();menu.focus();return;}
      shell.classList.add('bc-menu-open');
      menu.setAttribute('aria-expanded','true');
      menu.setAttribute('aria-label','Fechar menu');
    });
    const markActive=()=>{
      const hash=location.hash.replace('#','')||'painel';
      sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
        if(link.dataset.section===hash) link.setAttribute('aria-current','page');
        else link.removeAttribute('aria-current');
      });
    };
    sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
      link.addEventListener('click',()=>{if(window.innerWidth<=640)closeMenu();});
    });
    window.addEventListener('hashchange',markActive);
    window.addEventListener('bc:panelchange',markActive);
    document.addEventListener('click',event=>{
      if(window.innerWidth<=640 && shell.classList.contains('bc-menu-open') &&
        !sidebar.contains(event.target) && !menu.contains(event.target))closeMenu();
    });
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && shell.classList.contains('bc-menu-open')){closeMenu();menu.focus();}
    });
    window.addEventListener('resize',()=>{if(window.innerWidth>640)closeMenu();});
    markActive();
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();