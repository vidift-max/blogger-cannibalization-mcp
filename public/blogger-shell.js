(() => {
  const start = () => {
    if (document.querySelector('.bc-shell')) return;
    const content = document.querySelector('main.wrap') ||
      document.querySelector('div.container') ||
      document.querySelector('body > main');
    if (!content) return;
    const path = location.pathname;
    const items = [
      {href:'/',label:'Visão geral',icon:'▦',match:p=>p==='/'||p==='/index.html'},
      {href:'/articles.html',label:'Artigos',icon:'▤',match:p=>p==='/articles.html'},
      {href:'/pages.html',label:'Páginas',icon:'▧',match:p=>p==='/pages.html'},
      {href:'/theme.html',label:'Tema',icon:'◈',match:p=>p==='/theme.html'},
      {href:'/settings.html',label:'Configurações',icon:'⚙',match:p=>p==='/settings.html'||['/analysis.html','/corrections.html','/proposals.html'].includes(p)}
    ];
    const shell=document.createElement('div');
    shell.className='bc-shell';
    const sidebar=document.createElement('aside');
    sidebar.className='bc-sidebar';
    sidebar.setAttribute('aria-label','Menu lateral');
    let issueCount = 0;
    try {
      const saved = JSON.parse(sessionStorage.getItem('bloggerSeoAnalysis') || 'null');
      const list = saved && saved.analysis && Array.isArray(saved.analysis.articles) ? saved.analysis.articles : [];
      issueCount = list.reduce((sum, article) => sum + (Array.isArray(article.problems) ? article.problems.length : 0), 0);
    } catch {}
    sidebar.innerHTML='<div class="bc-brand"><span class="bc-brand-mark">B</span><span>Blogger<br>SEO Intelligence</span></div><div class="bc-caption">Espaço de trabalho</div><nav class="bc-nav" aria-label="Navegação principal">'+
      items.map(item=>'<a href="'+item.href+'" '+(item.match(path)?'aria-current="page"':'')+'><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span>'+(item.href==='/analysis.html' && issueCount ? '<span class="bc-alert-count" aria-label="'+issueCount+' alertas">'+issueCount+'</span>' : '')+'</a>').join('')+
      '</nav><div class="bc-sidebar-note">Ferramentas para organizar, analisar e revisar o conteúdo dos seus blogs. As alterações só seguem para o Blogger após sua aprovação.</div>';
    const workspace=document.createElement('div');
    workspace.className='bc-workspace';
    const top=document.createElement('div');
    top.className='bc-topbar';
    const label=items.find(item=>item.match(path))?.label||'Central editorial';
    top.innerHTML='<button class="bc-menu" type="button" aria-label="Abrir menu" aria-expanded="false">☰</button><div class="bc-context"><strong>'+label+'</strong><br>Central editorial Blogger</div><div class="bc-context">SEO Intelligence</div>';
    const area=document.createElement('div');
    area.className='bc-content';
    content.parentNode.insertBefore(shell,content);
    shell.append(sidebar,workspace);
    workspace.append(top,area);
    area.append(content);
    if (path === '/articles.html' || path === '/pages.html') {
    const fabWrap=document.createElement('div');
    fabWrap.className='bc-fab-wrap';
    fabWrap.innerHTML='<div class="bc-fab-menu" id="bcCreateMenu" role="group" aria-label="Criar conteúdo" hidden><a href="/editorial-create.html?type=article"><span aria-hidden="true">▤</span>Nova postagem</a><a href="/editorial-create.html?type=page"><span aria-hidden="true">▧</span>Nova página</a></div><button class="bc-fab" type="button" aria-label="Criar conteúdo" aria-expanded="false" aria-controls="bcCreateMenu">+</button>';
    shell.append(fabWrap);
    const fab=fabWrap.querySelector('.bc-fab');
    const fabMenu=fabWrap.querySelector('.bc-fab-menu');
    const closeFab=()=>{fabMenu.hidden=true;fab.setAttribute('aria-expanded','false');fab.setAttribute('aria-label','Criar conteúdo');};
    fab.addEventListener('click',()=>{
      const opening=fabMenu.hidden;
      fabMenu.hidden=!opening;
      fab.setAttribute('aria-expanded',String(opening));
      fab.setAttribute('aria-label',opening?'Fechar opções de criação':'Criar conteúdo');
    });
    fabMenu.querySelectorAll('a').forEach(link=>link.addEventListener('click',event=>{
      const selectedBlog=document.querySelector('#blogSelect');
      if(selectedBlog?.value){
        event.preventDefault();
        const destination=new URL(link.href,window.location.origin);
        destination.searchParams.set('blogId',selectedBlog.value);
        closeFab();
        window.location.assign(destination.href);
        return;
      }
      closeFab();
    }));
    document.addEventListener('click',event=>{
      if(!fabWrap.contains(event.target)) closeFab();
    });
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && !fabMenu.hidden){closeFab();fab.focus();}
    });
    }
    const menu=top.querySelector('.bc-menu');
    const closeMenu=()=>{
      shell.classList.remove('bc-menu-open');
      menu.setAttribute('aria-expanded','false');
      menu.setAttribute('aria-label','Abrir menu');
    };
    menu.addEventListener('click',()=>{
      const open=shell.classList.toggle('bc-menu-open');
      menu.setAttribute('aria-expanded',String(open));
      menu.setAttribute('aria-label',open?'Fechar menu':'Abrir menu');
    });
    sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
      link.addEventListener('click',()=>{if(window.innerWidth<=640) closeMenu();});
    });
    document.addEventListener('click',event=>{
      if(window.innerWidth<=640 && shell.classList.contains('bc-menu-open') &&
        !sidebar.contains(event.target) && !menu.contains(event.target)) closeMenu();
    });
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape' && shell.classList.contains('bc-menu-open')) closeMenu();
    });
    window.addEventListener('resize',()=>{
      if(window.innerWidth>640) closeMenu();
    });
  };
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();
