(() => {
  const start = () => {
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
      {href:'/',label:'Visão geral',icon:'▦',match:p=>p==='/'||p==='/index.html'},
      {href:'/articles.html',label:'Artigos',icon:'▤',match:p=>p==='/articles.html'},
      {href:'/pages.html',label:'Páginas',icon:'▧',match:p=>p==='/pages.html'},
      {href:'/editorial-create.html',label:'Central Editorial',icon:'◉',match:p=>p==='/editorial-create.html'||p==='/corrections-center.html'||p==='/corrections.html'||p==='/proposals.html'||p==='/page-corrections.html',
        submenu:[['/editorial-create.html','Criação com Claude'],['/editorial-create.html#htmlArchitectureLibrary','Biblioteca de arquiteturas'],['/editorial-create.html#editorialDraftList','Histórico de rascunhos'],['/corrections-center.html','Central de Correções'],['/articles.html#auditTitle','Análise profunda de artigos'],['/pages.html#auditTitle','Análise específica de páginas'],['/analysis.html','Canibalização e oportunidades'],['/analysis.html#feedMonitorCard','Monitoramento do feed']]},
      {href:'/theme.html',label:'Tema',icon:'◈',match:p=>p==='/theme.html'||p==='/blogger-settings.html'||p==='/domain-guide.html',submenu:[['/theme.html#themeAudit','Auditoria de tema e estrutura'],['/theme.html#html-root','HTML/XML raiz'],['/domain-guide.html','Assistente de domínio e HTTPS'],['/blogger-settings.html','Configurações do Blogger']]},
      {href:'/settings.html',label:'Configurações',icon:'⚙',match:p=>p==='/settings.html'||p==='/blog-profile.html'||p==='/performance.html'||p==='/indexing.html',submenu:[['/settings.html','Preferências e integrações'],['/blog-profile.html','Perfil global do blog'],['/performance.html','Google PageSpeed'],['/indexing.html','Google Search Console e AdSense']]}
    ];
    const nativeItems = [
      {href:'#',label:'Artigos',icon:'▤',external:true,bloggerRoute:'posts',hint:'Abre as postagens do Blogger selecionado.'},
      {href:'#',label:'Estatísticas',icon:'▥',external:true,bloggerRoute:'stats',hint:'Abre as estatísticas do Blogger selecionado.'},
      {href:'#',label:'Comentários',icon:'▤',external:true,bloggerRoute:'comments',hint:'Abre os comentários do Blogger selecionado.'},
      {href:'#',label:'Ganhos',icon:'＄',external:true,bloggerRoute:'earnings',hint:'Abre a área de ganhos do Blogger selecionado.'},
      {href:'#',label:'Páginas',icon:'▧',external:true,bloggerRoute:'pages',hint:'Abre as páginas do Blogger selecionado.'},
      {href:'#',label:'Esquema e gadgets',icon:'▦',external:true,bloggerRoute:'layout',hint:'Abre o esquema e os gadgets do Blogger selecionado.'},
      {href:'#',label:'Tema',icon:'◈',external:true,bloggerRoute:'theme',hint:'Abre os temas do Blogger selecionado.',submenu:[{href:'#',label:'HTML/XML raiz',icon:'&lt;/&gt;',external:true,bloggerRoute:'theme-html',hint:'Abre o editor HTML/XML dentro da área Tema.'}]},
      {href:'#',label:'Configurações',icon:'⚙',external:true,bloggerRoute:'settings',hint:'Abre as configurações originais do Blogger selecionado.'},
      {href:'#',label:'Ver blog',icon:'↗',activeBlog:true}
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
      const external = item.external ? ' data-bc-original-link aria-disabled="true"' : '';
      const active = item.activeBlog ? ' data-bc-active-blog aria-disabled="true"' : '';
      const current = item.match && item.match(path) ? ' aria-current="page"' : '';
      const route = item.bloggerRoute ? ' data-bc-blogger-route="'+item.bloggerRoute+'"' : '';
      const title = item.hint ? ' title="'+item.hint+'"' : '';
      const suffix = item.external ? '<small class="bc-nav-external">Blogger ↗</small>' : '';
      const count = item.label.startsWith('Artigos')&&issueCount ? '<span class="bc-alert-count" aria-label="'+issueCount+' alertas">'+issueCount+'</span>' : '';
      return '<a href="'+item.href+'"'+external+active+current+route+title+'><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span>'+suffix+count+'</a>';
    };
    sidebar.innerHTML =
      '<div class="bc-brand"><span class="bc-brand-mark">B</span><span>Blogger<br>SEO Intelligence</span></div>'+
      '<div class="bc-caption">Blogger SEO Intelligence</div>'+
      '<nav class="bc-nav" aria-label="Menu principal SEO Intelligence">'+
      items.map(item=>'<a href="'+item.href+'" '+(item.match(path)?'aria-current="page"':'')+'><span class="bc-nav-icon">'+item.icon+'</span><span>'+item.label+'</span></a>'+
        (item.submenu?'<div class="bc-subnav" aria-label="Opções de '+item.label+'">'+item.submenu.map(([href,label])=>'<a href="'+href+'">'+label+'</a>').join('')+'</div>':'')
      ).join('')+
      '</nav><div class="bc-nav-divider" role="separator"></div>'+
      '<div class="bc-caption">Painel Blogger original</div>'+
      '<div class="bc-blogger-login">'+
        '<button type="button" class="bc-blogger-login-button" data-bc-blogger-login>Entrar no Blogger</button>'+
        '<p class="bc-blogger-login-help" data-bc-blogger-login-status role="status" aria-live="polite">Entre uma vez no Google por esta opção. Depois, volte a esta aba para usar todos os menus originais.</p>'+
      '</div>'+
      '<nav class="bc-nav" aria-label="Áreas originais do Blogger">'+nativeItems.map(item=>linkMarkup(item)+(item.submenu?'<div class="bc-subnav" aria-label="Opções de '+item.label+'">'+item.submenu.map(linkMarkup).join('')+'</div>':'')).join('')+'</nav>'+
      '<div class="bc-nav-divider" role="separator"></div>'+
      '<div class="bc-sidebar-note">Use este painel para consultar e conferir o estado real do blog no Blogger. Diagnósticos, propostas e correções ficam no Blogger SEO Intelligence. Os atalhos oficiais reutilizam a mesma aba do Blogger para evitar novos logins a cada clique.</div>';
    const workspace=document.createElement('div');
    workspace.className='bc-workspace';
    const top=document.createElement('div');
    top.className='bc-topbar';
    const label=path==='/editorial-create.html'?'Criação com Claude':items.find(item=>item.match(path))?.label||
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
            const bloggerId=String(blog?.blogger_blog_id||'');
            if(/^\d+$/.test(bloggerId)){
              const routes={
                posts:'posts',pages:'pages',stats:'stats/week',comments:'comments',
                earnings:'earnings',layout:'layout',theme:'themes',settings:'settings','theme-html':'themes/edit'
              };
              document.querySelectorAll('[data-bc-blogger-route]').forEach(link=>{
                const route=routes[link.dataset.bcBloggerRoute];
                if(route){link.href='https://www.blogger.com/blog/'+route+'/'+encodeURIComponent(bloggerId);link.removeAttribute('aria-disabled');}
              });
            }
            activeBlogLink.href=publicUrl;
            activeBlogLink.removeAttribute('aria-disabled');
            activeBlogLink.title='Abrir '+(blog.name||'o blog')+' na aba do Blogger';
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
            activeBlogLink.title='Selecione um blog ativo na Visão geral para abrir o site.';
          }
        }).catch(()=>{activeBlogLink.title='Não foi possível identificar o blog ativo. Abra a Visão geral e selecione um blog.';});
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
    // One explicit entry point authenticates on Blogger's home/dashboard.
    // Keep this app tab open so the user can return to the complete native menu.
    const bloggerLoginButton=sidebar.querySelector('[data-bc-blogger-login]');
    const bloggerLoginStatus=sidebar.querySelector('[data-bc-blogger-login-status]');
    let bloggerLoginPendingReturn=false;
    let bloggerLoginReturnHandled=false;
    let bloggerLoginWindow=null;
    const detectBloggerReturn=()=>{
      if(!bloggerLoginPendingReturn || bloggerLoginReturnHandled || document.visibilityState==='hidden') return;
      bloggerLoginReturnHandled=true;
      bloggerLoginPendingReturn=false;
      // Returning to the app is not proof of authentication. Keep the exact
      // Blogger window alive so every native menu uses the same signed-in context.
      sidebar.dataset.bcBloggerLoginReturned='true';
      if(bloggerLoginStatus) bloggerLoginStatus.textContent='Você voltou à plataforma. A janela do Blogger continua aberta. Toque em qualquer menu original; ele será carregado nessa mesma janela, mantendo a sessão do Google.';
    };
    // Browsers do not expose Blogger's cross-origin sign-in state. Detect the
    // user's first return to this tab instead of guessing or forcing a redirect.
    document.addEventListener('visibilitychange',()=>{
      if(document.visibilityState==='visible') detectBloggerReturn();
    });
    window.addEventListener('focus',detectBloggerReturn);
    bloggerLoginButton?.addEventListener('click',()=>{
      bloggerLoginPendingReturn=true;
      bloggerLoginReturnHandled=false;
      delete sidebar.dataset.bcBloggerLoginReturned;
      const opened=window.open('https://www.blogger.com/','bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes');
      if(opened){
        bloggerLoginWindow=opened;
        try{opened.opener=null;}catch{}
        if(bloggerLoginStatus) bloggerLoginStatus.textContent='Faça login normalmente no Google/Blogger. Não feche essa janela: volte à plataforma e escolha um menu; ele será aberto na mesma janela e na mesma sessão.';
      }else{
        bloggerLoginPendingReturn=false;
        if(bloggerLoginStatus) bloggerLoginStatus.textContent='O navegador bloqueou a nova aba. Permita pop-ups para este site e toque novamente em Entrar no Blogger.';
      }
    });
    // Keep and navigate the same WindowProxy used for sign-in. This avoids
    // closing the authenticated context and then creating a fresh login flow.
    const navigateBloggerWindow=destination=>{
      try {
        if(bloggerLoginWindow && !bloggerLoginWindow.closed){
          bloggerLoginWindow.location.href=destination;
          bloggerLoginWindow.focus();
          return true;
        }
      } catch {}
      const opened=window.open(destination,'bloggerOriginal','popup=yes,width=1100,height=800,resizable=yes,scrollbars=yes');
      if(opened){
        bloggerLoginWindow=opened;
        try{opened.opener=null;}catch{}
        return true;
      }
      return false;
    };
    sidebar.querySelectorAll('[data-bc-original-link], [data-bc-active-blog]').forEach(link=>{
      link.addEventListener('click',event=>{
        if(link.getAttribute('aria-disabled')==='true' || !link.href || link.getAttribute('href')==='#'){
          event.preventDefault();
          return;
        }
        event.preventDefault();
        if(!navigateBloggerWindow(link.href) && bloggerLoginStatus){
          bloggerLoginStatus.textContent='O navegador bloqueou a abertura do Blogger. Permita pop-ups para este site e toque novamente no menu.';
        }
      });
    });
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
    sidebar.querySelectorAll('.bc-nav a').forEach(link=>{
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
