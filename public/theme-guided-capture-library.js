const DB_NAME = 'bc-guided-layout-capture-v1';
const STORE = 'approved-captures';

function openCaptureDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCaptures(blogId) {
  const db = await openCaptureDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || [])
        .filter(item => item && item.blogId === String(blogId) && item.blob instanceof Blob)
        .sort((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt))));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function deleteCapture(id, blogId) {
  const db = await openCaptureDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.objectStore(STORE).delete('progress:' + blogId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('A remoção foi cancelada.'));
    });
  } finally {
    db.close();
  }
}

function renderLibrary(root, captures, status) {
  const list = root.querySelector('[data-saved-capture-list]');
  const summary = root.querySelector('[data-saved-capture-summary]');
  list.replaceChildren();
  const groups = new Map();
  for (const item of captures) {
    const key = item.missionTitle || item.missionId || 'Área não identificada';
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  summary.textContent = captures.length
    ? captures.length + ' captura(s) guardada(s) neste navegador · ' +
      [...groups].map(([name, count]) => name + ': ' + count).join(' · ')
    : 'Nenhuma captura aprovada foi encontrada para este blog neste navegador.';
  for (const item of captures) {
    const card = document.createElement('article');
    card.className = 'saved-capture-item';
    const image = document.createElement('img');
    const url = URL.createObjectURL(item.blob);
    image.src = url;
    image.alt = 'Captura guardada: ' + (item.missionTitle || 'área do Layout');
    image.loading = 'lazy';
    image.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    image.addEventListener('error', () => URL.revokeObjectURL(url), { once: true });
    const details = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = (item.missionTitle || 'Área do Layout') + ' · captura ' + (item.order || 1);
    const meta = document.createElement('p');
    const date = item.capturedAt ? new Date(item.capturedAt).toLocaleString() : 'data não informada';
    meta.textContent = date + ' · ' + Math.round((item.size || item.blob.size) / 1024) + ' KB · ' + (item.width || '?') + ' × ' + (item.height || '?');
    const actions = document.createElement('div');
    actions.className = 'saved-capture-actions';
    const download = document.createElement('a');
    download.className = 'button secondary';
    download.textContent = 'Baixar imagem';
    download.href = URL.createObjectURL(item.blob);
    download.download = 'layout-' + String(item.missionId || 'captura').replace(/[^a-z0-9_-]/gi, '-') + '-' + (item.order || 1) + '.webp';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button danger';
    remove.textContent = 'Excluir captura';
    remove.addEventListener('click', async () => {
      if (!window.confirm('Excluir esta captura? O progresso das missões será reiniciado para evitar considerar concluída uma área sem todas as evidências.')) return;
      remove.disabled = true;
      try {
        await deleteCapture(item.id, item.blogId);
        card.remove();
        status.textContent = 'Captura excluída. O progresso das missões foi reiniciado para que a área possa ser conferida novamente.';
        root.dispatchEvent(new CustomEvent('guided-capture-library:changed'));
      } catch {
        remove.disabled = false;
        status.textContent = 'Não foi possível excluir a captura. Tente novamente.';
      }
    });
    actions.append(download, remove);
    details.append(title, meta, actions);
    card.append(image, details);
    list.append(card);
  }
}

function initCaptureLibrary() {
  const root = document.getElementById('guidedCaptureLibrary');
  if (!root) return;
  const status = root.querySelector('[data-saved-capture-status]');
  const refresh = root.querySelector('[data-refresh-saved-captures]');
  const load = async () => {
    const blogId = String(window.__selectedBloggerBlogId || '');
    if (!blogId) {
      status.textContent = 'Selecione um blog na Visão geral para consultar as capturas guardadas.';
      renderLibrary(root, [], status);
      return;
    }
    status.textContent = 'Consultando as capturas guardadas neste navegador…';
    try {
      const captures = await readCaptures(blogId);
      renderLibrary(root, captures, status);
      status.textContent = 'Galeria local atualizada. As imagens permanecem neste navegador e não foram enviadas para um servidor.';
    } catch {
      status.textContent = 'Não foi possível abrir a galeria local. Verifique se o navegador permite armazenamento neste site.';
    }
  };
  refresh?.addEventListener('click', load);
  root.addEventListener('guided-capture-library:changed', load);
  window.addEventListener('blogger:selected-blog-changed', load);
  load();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCaptureLibrary, { once: true });
  else initCaptureLibrary();
}
