(() => {
  const init = () => {
    const shell = document.querySelector('.bc-shell');
    const sidebar = shell?.querySelector('.bc-sidebar');
    const area = shell?.querySelector('.bc-content');
    if (!shell || !sidebar || !area || shell.dataset.bcWorkspaceReady === 'true') return;
    shell.dataset.bcWorkspaceReady = 'true';

    const routes = {
      posts: { title: 'Artigos', endpoint: '/api/integrations/blogger/workspace/posts' },
      pages: { title: 'Páginas', endpoint: '/api/integrations/blogger/workspace/pages' },
      comments: { title: 'Comentários', endpoint: '/api/integrations/blogger/workspace/comments' },
      stats: { title: 'Estatísticas', endpoint: 'stats' },
      earnings: { title: 'Ganhos', unavailable: 'A API oficial do Blogger não disponibiliza os relatórios de monetização/AdSense dentro deste painel.' },
      layout: { title: 'Esquema e gadgets', unavailable: 'A API oficial do Blogger não oferece leitura e edição completas do Layout e dos gadgets. Nenhuma alteração foi feita.' },
      theme: { title: 'Tema', unavailable: 'A API oficial não oferece a administração completa do Tema neste módulo. A auditoria de tema disponível na plataforma continua separada.' },
      'theme-html': { title: 'HTML/XML raiz', unavailable: 'O editor HTML/XML raiz não é exposto pela API oficial. Por segurança, esta área não tenta modificar o tema.' },
      settings: { title: 'Configurações', endpoint: 'settings' },
      'view-blog': { title: 'Ver blog', endpoint: 'blog' }
    };
    const csrf = () => {
      const part = document.cookie.split('; ').find(value => value.startsWith('csrf='));
      return part ? decodeURIComponent(part.slice(5)) : '';
    };
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = String(text);
      return node;
    };
    const clear = () => { area.replaceChildren(); };
    const message = (heading, body, kind='info') => {
      clear();
      const card = el('section', 'bc-native-panel bc-native-message bc-native-' + kind);
      card.append(el('h2', '', heading), el('p', '', body));
      area.append(card);
    };
    const api = async url => {
      const response = await fetch(url, {
        method: 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Accept': 'application/json' }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || 'request_failed');
        error.status = response.status;
        throw error;
      }
      return data;
    };
    const statusText = code => ({
      LIVE: 'Publicado', DRAFT: 'Rascunho', SCHEDULED: 'Programado',
      PUBLISHED: 'Publicado', PENDING: 'Aguardando aprovação', NEEDS_APPROVAL: 'Aguardando aprovação', SPAM: 'Spam', EMPTIED: 'Conteúdo removido'
    }[String(code || '').toUpperCase()] || String(code || '—'));

    const changedLineIndexes = (beforeHtml, afterHtml) => {
      const before = String(beforeHtml || '').split(/\\r?\\n/);
      const after = String(afterHtml || '').split(/\\r?\\n/);
      if (before.length * after.length > 1500000) return null;
      const rows = Array.from({ length: before.length + 1 }, () => new Uint16Array(after.length + 1));
      for (let i = before.length - 1; i >= 0; i--) {
        for (let j = after.length - 1; j >= 0; j--) {
          rows[i][j] = before[i] === after[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
        }
      }
      const changed = new Set();
      let i = 0, j = 0;
      while (i < before.length && j < after.length) {
        if (before[i] === after[j]) { i++; j++; continue; }
        if (rows[i][j + 1] >= rows[i + 1][j]) { changed.add(j); j++; }
        else { i++; if (j < after.length) changed.add(j); }
      }
      while (j < after.length) changed.add(j++);
      return { lines: after, changed };
    };

    const appendHtmlSource = (details, html, evidence) => {
      if (evidence?.status === 'verified' && typeof evidence.previousHtml === 'string') {
        const diff = changedLineIndexes(evidence.previousHtml, html);
        if (diff) {
          const status = el('p', 'bc-native-correction-confirmed', '● Correção confirmada no Blogger' +
            (evidence.appliedAt ? ' · ' + new Date(evidence.appliedAt).toLocaleString() : '') +
            ' · proposta ' + evidence.proposalId);
          details.append(status);
          const block = el('div', 'bc-native-html-diff');
          diff.lines.forEach((line, index) => {
            const row = el('div', 'bc-native-html-line');
            row.append(el('span', diff.changed.has(index) ? 'bc-native-green-dot' : 'bc-native-line-spacer',
              diff.changed.has(index) ? '●' : ''));
            row.append(el('span', 'bc-native-line-number', String(index + 1)));
            row.append(el('code', 'bc-native-line-code', line || ' '));
            block.append(row);
          });
          details.append(block);
          const previous = document.createElement('details');
          previous.className = 'bc-native-previous-html';
          previous.append(el('summary', '', 'Consultar HTML anterior à correção'));
          previous.append(el('pre', 'bc-native-html-source', evidence.previousHtml));
          details.append(previous);
          return;
        }
      }
      details.append(el('p', 'bc-native-note', 'O HTML foi consultado novamente no Blogger. Não há uma proposta aplicada e confirmada para este documento que permita marcar linhas corrigidas.'));
      details.append(el('pre', 'bc-native-html-source', html || 'O Blogger não retornou HTML para este documento.'));
    };

    const renderList = (config, data) => {
      clear();
      config.section = data.section;
      const header = el('section', 'bc-native-header');
      header.append(el('div', 'bc-native-eyebrow', 'PAINEL BLOGGER INTEGRADO'));
      header.append(el('h1', '', config.title));
      header.append(el('p', 'bc-native-subtitle', (data.blog?.name || 'Blog selecionado') + ' · Dados reais da API oficial do Blogger · Somente leitura'));
      const meta = el('div', 'bc-native-meta');
      meta.append(el('span', '', data.items.length + ' registros'));
      meta.append(el('span', '', 'Atualizado agora'));
      header.append(meta);
      const list = el('div', 'bc-native-list');
      if (!data.items.length) list.append(el('div', 'bc-native-empty', 'Nenhum registro encontrado para esta área.'));
      data.items.forEach(item => {
        const card = el('article', 'bc-native-item');
        const top = el('div', 'bc-native-item-top');
        top.append(el('h3', '', item.title || item.postTitle || ('Comentário de ' + (item.author || 'autor'))));
        if (item.status) top.append(el('span', 'bc-native-status', statusText(item.status)));
        card.append(top);
        if (item.author) card.append(el('p', 'bc-native-byline', 'Por ' + item.author));
        const excerpt = item.excerpt || item.content;
        if (excerpt) card.append(el('p', 'bc-native-excerpt', excerpt));
        if (['posts', 'pages'].includes(config.section) && item.id) {
          const details = document.createElement('details');
          details.className = 'bc-native-full-content';
          details.append(el('summary', '', 'Abrir conteúdo completo'));
          details.addEventListener('toggle', async () => {
            if (!details.open || details.dataset.loaded === 'true' || details.dataset.loading === 'true') return;
            details.dataset.loading = 'true';
            const loading = el('p', 'bc-native-muted', 'Carregando conteúdo original…');
            details.append(loading);
            try {
              const full = await api(config.endpoint + '/' + encodeURIComponent(item.id));
              loading.remove();
              const evidence = el('p', 'bc-native-note', 'Conteúdo consultado novamente na API oficial do Blogger. A confirmação de uma correção específica exige comparar este HTML com a versão anterior/proposta registrada; a plataforma não marca trechos como corrigidos sem essa evidência.');
              details.append(evidence);
              const textHeading = el('h4', 'bc-native-html-heading', 'Visualização do conteúdo');
              details.append(textHeading);
              details.append(el('pre', 'bc-native-full-text', full.item?.contentText || 'Este conteúdo não possui texto.'));
              const htmlHeading = el('h4', 'bc-native-html-heading', 'HTML consultado no Blogger');
              details.append(htmlHeading);
              if (full.item?.contentHtmlTruncated) {
                details.append(el('p', 'bc-native-note', 'O HTML excede o limite de visualização desta tela e foi limitado a 100 mil caracteres. Não serão exibidos marcadores de correção neste recorte.'));
              }
              appendHtmlSource(details, full.item?.contentHtml || '', full.item?.contentHtmlTruncated ? null : full.item?.correctionEvidence);
              details.dataset.loaded = 'true';
            } catch {
              loading.textContent = 'Não foi possível carregar o conteúdo completo. Tente fechar e abrir novamente.';
            } finally {
              details.dataset.loading = 'false';
            }
          });
          card.append(details);
        }
        const date = item.updated || item.published;
        if (date) {
          const parsed = new Date(date);
          card.append(el('p', 'bc-native-date', Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleString()));
        }
        if (item.labels?.length) card.append(el('p', 'bc-native-labels', 'Marcadores: ' + item.labels.join(', ')));
        if (item.url && /^https?:\/\//i.test(item.url)) {
          const link = el('a', 'bc-native-item-link', 'Ver no blog público');
          link.href = item.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
          card.append(link);
        }
        list.append(card);
      });
      area.append(header, list);
      if (data.partial) area.append(el('p', 'bc-native-warning', data.message || 'Resultado parcial.'));
    };
    const renderStats = data => {
      clear();
      const header = el('section', 'bc-native-header');
      header.append(el('div', 'bc-native-eyebrow', 'PAINEL BLOGGER INTEGRADO'));
      header.append(el('h1', '', 'Estatísticas'));
      header.append(el('p', 'bc-native-subtitle', (data.blog?.name || 'Blog selecionado') + ' · Visualizações do blog inteiro · Somente leitura'));
      const grid = el('div', 'bc-native-stats');
      const labels = [['sevenDays', 'Últimos 7 dias'], ['thirtyDays', 'Últimos 30 dias'], ['allTime', 'Total histórico']];
      labels.forEach(([key, label]) => {
        const card = el('article', 'bc-native-stat');
        card.append(el('span', '', label));
        const value = data.counts?.[key];
        card.append(el('strong', '', value === null || value === undefined ? '—' : Number(value).toLocaleString()));
        grid.append(card);
      });
      area.append(header, grid, el('p', 'bc-native-note', data.note || 'As métricas podem ter disponibilidade limitada pela API oficial.'));
    };
    const renderSettings = data => {
      clear();
      const header = el('section', 'bc-native-header');
      header.append(el('div', 'bc-native-eyebrow', 'PAINEL BLOGGER INTEGRADO'));
      header.append(el('h1', '', 'Configurações'));
      header.append(el('p', 'bc-native-subtitle', data.blog?.name || 'Blog selecionado'));
      const card = el('section', 'bc-native-panel');
      card.append(el('h2', '', data.blog?.name || 'Informações do blog'));
      const fields = [
        ['Endereço', data.blog?.url], ['Descrição', data.blog?.description],
        ['Idioma', data.blog?.locale?.language], ['País', data.blog?.locale?.country],
        ['Artigos', data.blog?.postsCount], ['Páginas', data.blog?.pagesCount],
        ['Última atualização', data.blog?.updated]
      ];
      fields.forEach(([label, value]) => {
        if (value !== null && value !== undefined && value !== '') {
          const row = el('p', 'bc-native-setting');
          row.append(el('strong', '', label + ': '), document.createTextNode(String(value)));
          card.append(row);
        }
      });
      card.append(el('h3', '', 'Opções nativas não expostas pela API'));
      (data.unsupportedNativeSettings || []).forEach(name => card.append(el('p', 'bc-native-muted', '• ' + name.replaceAll('_', ' '))));
      card.append(el('p', 'bc-native-warning', data.message || 'As opções indisponíveis não são presumidas nem alteradas.'));
      area.append(header, card);
    };
    const open = async route => {
      const config = routes[route];
      if (!config) return;
      sidebar.querySelectorAll('[data-bc-internal-link]').forEach(link => {
        link.classList.toggle('bc-native-active', link.dataset.bcBloggerRoute === route);
        if (link.dataset.bcBloggerRoute === route) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
      if (config.unavailable) {
        message(config.title, config.unavailable);
        return;
      }
      message(config.title, 'Carregando dados do blog selecionado…');
      try {
        if (config.endpoint === 'blog') {
          const selected = await api('/api/integrations/corrections/blogs');
          const blog = (selected.blogs || []).find(item => String(item.id) === String(selected.selectedBlogId || ''));
          let publicUrl;
          try {
            const parsed = new URL(blog?.url || '');
            if (parsed.protocol !== 'https:') throw new Error('invalid_blog_url');
            publicUrl = parsed.href;
          } catch { throw Object.assign(new Error('selected_blog_required'), { status: 409 }); }
          clear();
          const header = el('section', 'bc-native-header');
          header.append(el('div', 'bc-native-eyebrow', 'PRÉ-VISUALIZAÇÃO INTERNA'));
          header.append(el('h1', '', 'Ver blog'));
          header.append(el('p', 'bc-native-subtitle', (blog.name || 'Blog selecionado') + ' · Pré-visualização dentro da plataforma'));
          const frame = document.createElement('iframe');
          frame.className = 'bc-native-blog-frame';
          frame.title = 'Pré-visualização do blog ' + (blog.name || '');
          frame.src = publicUrl;
          frame.loading = 'lazy';
          frame.referrerPolicy = 'no-referrer';
          frame.setAttribute('sandbox', '');
          area.append(header, frame, el('p', 'bc-native-note', 'O blog é exibido em uma área isolada. Se o próprio site bloquear incorporação por política de segurança, o navegador poderá impedir a pré-visualização; a plataforma não contorna essa proteção.'));
        } else if (config.endpoint === 'stats' || config.endpoint === 'settings') {
          const selected = await api('/api/integrations/corrections/blogs');
          const blogId = String(selected.selectedBlogId || '');
          if (!blogId) throw Object.assign(new Error('selected_blog_required'), { status: 409 });
          const data = await api(config.endpoint === 'stats'
            ? '/api/integrations/blogger/pageviews?blogId=' + encodeURIComponent(blogId)
            : '/api/integrations/blogger/settings?blogId=' + encodeURIComponent(blogId));
          if (config.endpoint === 'stats') renderStats(data); else renderSettings(data);
        } else {
          const data = await api(config.endpoint);
          renderList(config, data);
        }
      } catch (error) {
        const messages = {
          401: 'Sua sessão da plataforma expirou. Entre novamente na Blogger SEO Intelligence.',
          403: 'A conexão Google não tem a autorização necessária para consultar o Blogger. Reconecte sua conta Google pela opção de integração da plataforma.',
          409: 'Selecione um blog ativo na Visão geral e confirme a conexão Google.',
          429: 'Muitas consultas em sequência. Aguarde um pouco e tente novamente.'
        };
        message(config.title, messages[error.status] || (
          error.message === 'blogger_authorization_expired'
            ? 'A autorização do Google expirou. Reconecte sua conta Google pela plataforma.'
            : 'Não foi possível carregar esta área. Nenhum conteúdo do Blogger foi alterado.'
        ), 'error');
        if (error.status === 403 || error.message === 'blogger_authorization_expired') {
          const connect = el('button', 'bc-native-connect', 'Conectar / renovar Google uma única vez');
          connect.type = 'button';
          connect.addEventListener('click', () => window.location.assign('/api/auth/google'));
          area.querySelector('.bc-native-message')?.append(connect);
        }
      }
    };

    sidebar.addEventListener('click', event => {
      const link = event.target.closest('a[data-bc-internal-link]');
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      open(link.dataset.bcBloggerRoute);
      if (window.innerWidth <= 640) {
        shell.classList.remove('bc-menu-open');
        shell.querySelector('.bc-menu')?.setAttribute('aria-expanded', 'false');
      }
    });
    window.BloggerInternalWorkspace = { open };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
