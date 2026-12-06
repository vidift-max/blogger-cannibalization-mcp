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

  async function api(path) {
    const response = await fetch('/api' + path, {
      credentials: 'same-origin',
      cache: 'no-store'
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
    cell.colSpan = 3;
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
        empty.colSpan = 3;
        empty.textContent = 'Nenhum resultado encontrado para este blog.';
        row.appendChild(empty);
        $('items').appendChild(row);
      } else {
        for (const item of result.items) {
          const row = document.createElement('tr');
          const titleCell = document.createElement('td');
          const titleWrap = document.createElement('div');
          titleWrap.className = 'item-title';
          const typeIcon = document.createElement('span');
          typeIcon.className = 'item-type-icon' + (type === 'pages' ? ' page' : '');
          typeIcon.setAttribute('role', 'img');
          typeIcon.setAttribute('aria-label', type === 'pages' ? 'Página' : 'Artigo');
          typeIcon.innerHTML = type === 'pages'
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.8h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V5.3A1.5 1.5 0 0 1 7.5 3.8Z"/><path d="M14 4v4h4M9 13h6M9 17h6"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17H7.5A2.5 2.5 0 0 0 5 21.5Z"/><path d="M5 4.5v17M9 7h7M9 11h7M9 15h5"/></svg>';
          titleWrap.appendChild(typeIcon);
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
          const dateCell = document.createElement('td');
          dateCell.textContent = formatDate(item.updated_at);
          const statusCell = document.createElement('td');
          const badge = document.createElement('span');
          badge.className = 'badge' + (item.availability_status === 'missing' ? ' missing' : '');
          badge.textContent = item.availability_status === 'missing' ? 'Não encontrado na última sincronização' : 'Disponível';
          statusCell.appendChild(badge);
          row.append(titleCell, dateCell, statusCell);
          $('items').appendChild(row);
        }
      }
      $('count').textContent = result.total + ' registro(s) · mostrando ' +
        (result.total ? offset + 1 : 0) + '–' + (offset + result.items.length);
      $('previous').disabled = offset === 0;
      $('next').disabled = !result.hasMore;
      message('Blog: ' + (result.blog.name || 'Selecionado') + ' · Catálogo atualizado a partir dos dados sincronizados.');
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
