(() => {
  const type = document.body.dataset.catalogType;
  const $ = id => document.getElementById(id);
  const pageSize = 50;
  let offset = 0;
  let blogs = [];

  function message(text, error = false) {
    $('message').textContent = text;
    $('message').style.background = error ? '#fef3f2' : '#eff8ff';
    $('message').style.color = error ? '#b42318' : '#175cd3';
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
  }

  function csrfToken() {
    const match = document.cookie.match(/(?:^|; )csrf=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  async function api(path, options = {}) {
    const response = await fetch('/api' + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.headers || {}),
        ...(options.method && options.method !== 'GET' ? { 'x-csrf-token': csrfToken() } : {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Falha ao consultar o catálogo.');
    return data;
  }

  async function loadBlogs() {
    const data = await api('/blogs');
    blogs = Array.isArray(data.blogs) ? data.blogs : [];
    const select = $('blogSelect');
    select.replaceChildren();
    for (const blog of blogs) {
      const option = document.createElement('option');
      option.value = blog.id;
      option.textContent = blog.name || blog.url || 'Blog ' + blog.id;
      select.appendChild(option);
    }
    if (!blogs.length) {
      message('Nenhum blog conectado foi encontrado. Conecte sua conta Google e tente novamente.', true);
      return;
    }
    await loadItems();
  }

  async function loadItems() {
    const blogId = $('blogSelect').value;
    if (!blogId) return;
    $('items').replaceChildren();
    const loading = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
    cell.textContent = 'Consultando catálogo…';
    loading.appendChild(cell);
    $('items').appendChild(loading);
    $('refresh').disabled = $('searchButton').disabled = true;
    try {
      const params = new URLSearchParams({
        blogId,
        type,
        q: $('search').value.trim(),
        limit: String(pageSize),
        offset: String(offset)
      });
      const result = await api('/catalog?' + params.toString());
      $('items').replaceChildren();
      if (!result.items.length) {
        const row = document.createElement('tr');
        const empty = document.createElement('td');
        empty.colSpan = 4;
        empty.textContent = 'Nenhum resultado encontrado para este blog.';
        row.appendChild(empty);
        $('items').appendChild(row);
      } else {
        for (const item of result.items) {
          const row = document.createElement('tr');
          const titleCell = document.createElement('td');
          const titleWrap = document.createElement('div');
          titleWrap.className = 'item-title';
          if (item.hero_image_url) {
            const thumbnail = document.createElement('img');
            thumbnail.className = 'item-hero-thumbnail';
            thumbnail.src = item.hero_image_url;
            thumbnail.alt = '';
            thumbnail.loading = 'lazy';
            thumbnail.decoding = 'async';
            thumbnail.addEventListener('error', () => thumbnail.remove(), { once: true });
            titleWrap.appendChild(thumbnail);
          } else {
            const placeholder = document.createElement('span');
            placeholder.className = 'item-hero-placeholder';
            placeholder.setAttribute('aria-hidden', 'true');
            titleWrap.appendChild(placeholder);
          }
          if (item.url) {
            const link = document.createElement('a');
            link.href = item.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = item.title || 'Sem título';
            titleWrap.appendChild(link);
          } else {
            const title = document.createElement('span');
            title.textContent = item.title || 'Sem título';
            titleWrap.appendChild(title);
          }
          titleCell.appendChild(titleWrap);
          const viewsCell = document.createElement('td');
          const views = item.ga4_page_views;
          if (views !== null && views !== undefined && Number.isSafeInteger(Number(views))) {
            viewsCell.textContent = Number(views).toLocaleString('pt-BR');
            viewsCell.title = 'Visualizações nos últimos 28 dias, conforme Google Analytics 4';
          } else {
            viewsCell.textContent = '—';
            viewsCell.title = 'Sem dados GA4 disponíveis para este conteúdo';
          }
          const dateCell = document.createElement('td');
          dateCell.textContent = formatDate(item.updated_at);
          const statusCell = document.createElement('td');
          const badge = document.createElement('span');
          badge.className = 'badge' + (item.availability_status === 'missing' ? ' missing' : '');
          badge.textContent = item.availability_status === 'missing' ? 'Não encontrado na última sincronização' : 'Disponível';
          statusCell.appendChild(badge);
          row.append(titleCell, viewsCell, dateCell, statusCell);
          $('items').appendChild(row);
        }
      }
      $('count').textContent = result.total + ' registro(s) · mostrando ' +
        (result.total ? offset + 1 : 0) + '–' + (offset + result.items.length);
      $('previous').disabled = offset === 0;
      $('next').disabled = !result.hasMore;
      message('Blog: ' + (result.blog.name || 'Selecionado') + ' · Catálogo sincronizado.' + (result.ga4_views_available ? ' Visualizações GA4: últimos 28 dias; consulta em ' + formatDate(result.ga4_views_fetched_at) + (result.ga4_views_stale ? ' (cache desatualizado).' : '.') : ' Visualizações GA4 ainda não disponíveis; confira a associação em Configurações.'));
    } catch (error) {
      message(error.message, true);
      $('items').replaceChildren();
    } finally {
      $('refresh').disabled = $('searchButton').disabled = false;
    }
  }

  $('blogSelect').addEventListener('change', () => { offset = 0; loadItems(); });
  $('searchButton').addEventListener('click', () => { offset = 0; loadItems(); });
  $('search').addEventListener('keydown', event => {
    if (event.key === 'Enter') { offset = 0; loadItems(); }
  });
  $('refresh').addEventListener('click', () => { offset = 0; loadItems(); });
  $('previous').addEventListener('click', () => { offset = Math.max(0, offset - pageSize); loadItems(); });
  $('next').addEventListener('click', () => { offset += pageSize; loadItems(); });

  loadBlogs().catch(error => message(error.message, true));
})();
