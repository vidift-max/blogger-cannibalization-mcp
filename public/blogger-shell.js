(() => {
  const start = async () => {
    // Do not build or reveal the internal navigation until the server confirms
    // that this browser has a valid platform session.
    try {
      const sessionResponse = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!sessionResponse.ok) return;
      await sessionResponse.json();
    } catch {
      return;
    }
    if (document.querySelector('.bc-shell')) return;
    const content = document.querySelector('main.wrap') ||
      document.querySelector('div.container') ||
      document.querySelector('body > main');
    if (!content) return;
    if (!window.BloggerIssueVisuals && !document.querySelector('script[data-bc-issue-visuals]')) {
      const visualScript=document.createElement('script');
      visualScript.src='/issue-visuals.js';
      visualScript.async=true;
      visualScript.dataset.bcIssueVisuals='true';
      document.head.append(visualScript);
    }
    const path = location.pathname;
    const items = [
      {href:'/app.html',label:'Visão geral',icon:'▦',navClass:'bc-blogger-orange-button',match:p=>p==='/app.html'||p==='/'||p==='/index.html'},
      {href:'/articles.html',label:'Artigos',icon:'▤',navClass:'bc-blogger-orange-button',match:p=>p==='/articles.html'},
      {href:'/pages.html',label:'Páginas',icon:'▧',navClass:'bc-blogger-orange-button',match:p=>p==='/pages.html'},
      {href:'/corrections-center.html',label:'Central Editorial',icon:'◉',match:p=>p==='/corrections-center.html'||p==='/corrections.html'||p==='/proposals.html'||p==='/page-corrections.html'||p==='/analysis.html',
        submenu:[['/corrections-center.html','Visão geral da Central Editorial'],['/articles.html#auditTitle','Auditoria de artigos'],['/pages.html#auditTitle','Auditoria de páginas'],['/analysis.html','Canibalização e oportunidades'],['/analysis.html#feedMonitorCard','Monitoramento do feed']]},
      {href:'/editorial-create.html',label:'Criação com Claude',icon:'✎',match:p=>p==='/editorial-create.html',
        submenu:[['/editorial-create.html#htmlArchitectureLibrary','Biblioteca de arquiteturas'],['/editorial-create.html#editorialDraftList','Histórico de rascunhos']]},
      {href:'/theme.html',label:'Layout e Gadgets',icon:'▦',match:p=>p==='/theme.html'||p==='/layout-gadgets.html',submenu:[['/theme.html','Examinar meu tema (XML)'],['/theme.html#layout','Mapa do Layout e Gadgets']]},
      {href:'/blogger-settings.html',label:'Configurações do Blogger',icon:'⚙',match:p=>p==='/blogger-settings.html'||p==='/domain-guide.html',submenu:[['/blogger-settings.html','Configurações originais do Blogger'],['/domain-guide.html','Guia de domínio e HTTPS']]},
      {href:'/settings.html',label:'Configurações da plataforma',icon:'☷',match:p=>p==='/settings.html'||p==='/blog-profile.html'||p==='/performance.html'||p==='/indexing.html',submenu:[['/settings.html','Preferências e integrações'],['/blog-profile.html','Perfil global do blog'],['/performance.html','Google PageSpeed'],['/indexing.html','Google Search Console e AdSense']]}
    ];
    const nativeItems = [
      {href:'#',label:'Artigos',icon:'▤',navClass:'bc-blogger-orange-button',external:true,bloggerRoute:'posts',hint:'Consulte artigos reais do blog, conteúdo e HTML original.'},
      {href:'#',label:'Páginas',icon:'▧',navClass:'bc-blogger-orange-button',external:true,bloggerRoute:'pages',hint:'Consulte páginas reais do blog, conteúdo e HTML original.'},
      {href:'https://www.blogger.com/',label:'Entrar no Blogger',icon:'↗',navClass:'bc-blogger-orange-button',activeBlog:true,hint:'Abra o painel oficial do Blogger em uma nova aba.'}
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
    const linkMarkup = item => {
      const external = item.external ? ' data-bc-internal-link' : '';
      const active = item.activeBlog ? ' data-bc-active-blog target="_blank" rel="noopener noreferrer"' : '';
      const current = item.match && item.match(path) ? ' aria-current="page"' : '';
      const route = item.bloggerRoute ? ' data-bc-blogger-route="'+item.bloggerRoute+'"' : '';
      const title = item.hint ? ' title="'+item.hint+'"' : '';
      const navClass = item.navClass ? ' class="'+item.navClass+'"' : '';
      const suffix = item.external ? '<small class="bc-nav-external">Interno</small>' : '';
      const count = item.label.startsWith('Artigos')&&issueCount ? '<span class="bc-alert-count" aria-label="'+issueCount+' alertas">'+issueCount+'</span>' : '';
      return '<a href="'+item.href+'"'+navClass+external+active+current+route+title+'><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span>'+suffix+count+'</a>';
    };
    sidebar.innerHTML =
      '<div class="bc-brand"><span class="bc-brand-mark">B</span><span>Blogger<br>SEO Intelligence</span></div>'+
      '<div class="bc-caption">Blogger SEO Intelligence</div>'+
      '<nav class="bc-nav" aria-label="Menu principal SEO Intelligence">'+
      items.map(item=>'<a href="'+item.href+'" '+(item.navClass?'class="'+item.navClass+'" ':'')+(item.match(path)?'aria-current="page"':'')+'><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span></a>'+
        (item.submenu?'<div class="bc-subnav" aria-label="Opções de '+item.label+'">'+item.submenu.map(([href,label])=>'<a href="'+href+'">'+label+'</a>').join('')+'</div>':'')
      ).join('')+
      '</nav><div class="bc-nav-divider" role="separator"></div>'+
      '<div class="bc-caption">Painel Blogger original</div>'+
      '<div class="bc-blogger-login">'+
        '<p class="bc-blogger-login-help" role="status">Conecte sua conta Google à plataforma uma única vez. Depois, os menus consultam o blog selecionado aqui, sem pedir um novo login a cada clique.</p>'+
      '</div>'+
      '<nav class="bc-nav" aria-label="Áreas originais do Blogger">'+nativeItems.map(item=>linkMarkup(item)+(item.submenu?'<div class="bc-subnav" aria-label="Opções de '+item.label+'">'+item.submenu.map(linkMarkup).join('')+'</div>':'')).join('')+'</nav>'+
      '<div class="bc-nav-divider" role="separator"></div>'+
      '<div class="bc-sidebar-note">Artigos e páginas são consultados diretamente no Blogger. Use o botão de acesso para abrir o painel oficial em outra aba. Layout, Gadgets e configurações têm ferramentas próprias no Blogger SEO Intelligence.</div>';
    const workspace=document.createElement('div');
    workspace.className='bc-workspace';
    const top=document.createElement('div');
    top.className='bc-topbar';
    const label=items.find(item=>item.match(path))?.label||
      nativeItems.find(item=>item.match?.(path))?.label||
      (path==='/blogger-settings.html'?'Configurações originais':path==='/corrections-center.html'?'Central Editorial':path==='/editorial-create.html'?'Criação com Claude':'Painel Blogger');
    top.innerHTML='<button class="bc-menu" type="button" aria-label="Abrir menu com painel Blogger original" aria-expanded="false">☰ Menu</button><div class="bc-context"><strong>'+label+'</strong><br>Central editorial Blogger</div><div class="bc-context">SEO Intelligence</div>';
    const area=document.createElement('div');
    area.className='bc-content';
    content.parentNode.insertBefore(shell,content);
    shell.append(sidebar,workspace);
    workspace.append(top,area);
    area.append(content);

    const profileStatus=document.createElement('span');
    profileStatus.className='bc-profile-status';
    profileStatus.setAttribute('role','status');
    profileStatus.setAttribute('aria-live','polite');
    top.append(profileStatus);
    const activeBlogLink=sidebar.querySelector('[data-bc-active-blog]');
    if(activeBlogLink){
      fetch('/api/integrations/corrections/blogs',{credentials:'same-origin',cache:'no-store'})
        .then(response=>response.ok?response.json():Promise.reject(new Error('active_blog_unavailable')))
        .then(data=>{
          const blog=(data.blogs||[]).find(item=>String(item.id)===String(data.selectedBlogId||''));
          let publicUrl=null;
          try {
            const parsed=new URL(blog?.url||'');
            if(parsed.protocol==='https:'||parsed.protocol==='http:') publicUrl=parsed.href;
          } catch {}
          if(publicUrl){
            // Native Blogger menu entries remain internal links. Never rewrite
            // them to blogger.com; the workspace controller owns navigation.
            activeBlogLink.href='https://www.blogger.com/';
            activeBlogLink.target='_blank';
            activeBlogLink.rel='noopener noreferrer';
            activeBlogLink.removeAttribute('aria-disabled');
            activeBlogLink.title='Abrir o painel oficial do Blogger; blog selecionado: '+(blog.name||'blog ativo');
            const profileCsrf=()=>{const item=document.cookie.split('; ').find(value=>value.startsWith('csrf='));return item?decodeURIComponent(item.slice(5)):'';};
            const profileRequest=async(url,options={})=>{
              const headers={...(options.headers||{})};
              if(options.method&&options.method!=='GET')headers['x-csrf-token']=profileCsrf();
              if(options.body)headers['content-type']='application/json';
              const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options,headers});
              const result=await response.json().catch(()=>({}));
              if(!response.ok)throw new Error(result.message||result.error||'profile_setup_failed');
              return result;
            };
            profileRequest('/api/blogs/'+encodeURIComponent(blog.id)+'/profile')
              .then(async profile=>{
                if(profile.profile){profileStatus.textContent='Perfil global do blog carregado';return;}
                const setupKey='bc-profile-setup:'+String(blog.id);
                if(sessionStorage.getItem(setupKey)==='attempted'){profileStatus.textContent='A preparação inicial já foi tentada nesta sessão. Se o perfil não apareceu, abra Configurações → Perfil global do blog para revisar e tentar novamente.';return;}
                sessionStorage.setItem(setupKey,'attempted');
                profileStatus.textContent='Preparando o perfil: sincronizando artigos e páginas…';
                await profileRequest('/api/blogs/'+encodeURIComponent(blog.id)+'/sync',{method:'POST',body:'{}'});
                const refreshedProfile=await profileRequest('/api/blogs/'+encodeURIComponent(blog.id)+'/profile');
                if(!refreshedProfile.profile){
                  profileStatus.textContent='Examinando idioma, nicho, público e conteúdo…';
                  await profileRequest('/api/blogs/'+encodeURIComponent(blog.id)+'/profile/scan',{method:'POST',body:'{}'});
                }
                profileStatus.textContent='Perfil global criado. Revise e confirme em Configurações.';
              })
              .catch(error=>{profileStatus.textContent=error.message==='blog_profile_migration_pending'?'Atualização estrutural necessária para criar o perfil.':'Perfil ainda não preparado. Abra Configurações → Perfil global do blog para continuar.';});
          }else{
            activeBlogLink.title='Abra o Blogger e escolha o blog que deseja administrar.';
          }
        }).catch(()=>{activeBlogLink.title='Abra o painel oficial do Blogger em uma nova aba.';});
    }

    if (path === '/articles.html' || path === '/pages.html') {
      const fabWrap=document.createElement('div');
      fabWrap.className='bc-fab-wrap';
      const createType = path === '/articles.html' ? 'article' : 'page';
      const createLabel = createType === 'article' ? 'Criar novo artigo' : 'Criar nova página';
      fabWrap.innerHTML='<button class="bc-fab" type="button" aria-label="'+createLabel+'">+</button>';
      shell.append(fabWrap);
      const fab=fabWrap.querySelector('.bc-fab');
      fab.addEventListener('click',()=>{
        const destination=new URL('/editorial-create.html',window.location.origin);
        destination.searchParams.set('type',createType);
        const selectedBlog=document.querySelector('#blogSelect');
        if(selectedBlog?.value) destination.searchParams.set('blogId',selectedBlog.value);
        window.location.assign(destination.href);
      });
    }
    // Load the internal Blogger workspace controller. Native menu actions stay
    // inside this application; no Blogger dashboard popup or external redirect.
    if(!document.querySelector('script[data-bc-workspace]')){
      const workspaceScript=document.createElement('script');
      workspaceScript.src='/blogger-workspace.js';
      workspaceScript.defer=true;
      workspaceScript.dataset.bcWorkspace='true';
      document.head.append(workspaceScript);
    }
    const menu=top.querySelector('.bc-menu');
    const closeMenu=()=>{
      shell.classList.remove('bc-menu-open');
      menu.setAttribute('aria-expanded','false');
      menu.setAttribute('aria-label','Abrir menu com painel Blogger original');
    };
    menu.addEventListener('click',()=>{
      const open=shell.classList.toggle('bc-menu-open');
      menu.setAttribute('aria-expanded',String(open));
      menu.setAttribute('aria-label',open?'Fechar menu':'Abrir menu com painel Blogger original');
    });
    sidebar.querySelectorAll('.bc-nav a:not([data-bc-internal-link])').forEach(link=>{
      link.addEventListener('click',event=>{
        if(link.hasAttribute('data-bc-active-blog')&&link.getAttribute('aria-disabled')==='true'){
          event.preventDefault();
          return;
        }
        if(window.innerWidth<=640) closeMenu();
      });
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
