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

async function deleteCapture(id, blogId, captureRunId) {
  const db = await openCaptureDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.delete(id);
      if (captureRunId) {
        store.delete('progress:' + blogId + ':' + captureRunId);
        const active = store.get('active-run:' + blogId);
        active.onsuccess = () => {
          if (active.result?.captureRunId === captureRunId) store.delete('active-run:' + blogId);
        };
      }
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
    const key = (item.captureRunId ? item.captureRunId.slice(0, 8) : 'legado') + ' · ' + (item.missionTitle || item.missionId || 'Área não identificada');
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
    title.textContent = (item.missionTitle || 'Área do Layout') + ' · captura ' + (item.order || 1) + ' · rodada ' + (item.captureRunId ? item.captureRunId.slice(0, 8) : 'legado sem identificação');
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
        await deleteCapture(item.id, item.blogId, item.captureRunId);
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

function csrfToken() {
  const item = document.cookie.split('; ').find(value => value.startsWith('csrf='));
  return item ? decodeURIComponent(item.slice(5)) : '';
}

async function apiJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.method && options.method !== 'GET') headers['x-csrf-token'] = csrfToken();
  if (options.body && !(options.body instanceof FormData)) headers['content-type'] = 'application/json';
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || 'Falha na operação da galeria central.');
  return data;
}

function blockerMessage(blockers = []) {
  const labels = {
    migration_038_not_applied: 'a atualização segura do banco ainda não foi aplicada',
    migration_039_not_applied: 'a proteção de reservas de upload ainda não foi aplicada',
    migration_041_not_applied: 'a separação das inspeções por rodada ainda não foi aplicada',
    private_object_storage_not_configured: 'o armazenamento privado ainda não está configurado'
  };
  return blockers.map(item => labels[item] || item).join('; ') || 'serviço indisponível';
}

async function loadCentralGallery(root, blogId, status) {
  const list = root.querySelector('[data-central-capture-list]');
  list.replaceChildren();
  const history = await apiJson('/api/editorial/media/guided-captures/runs?blogId=' + encodeURIComponent(blogId));
  let total = 0;
  for (const run of history.runs || []) {
    const data = await apiJson('/api/editorial/media/guided-captures?blogId=' + encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(run.id));
    for (const item of data.captures || []) {
      total++;
      const card = document.createElement('article');
      card.className = 'saved-capture-item';
      const image = document.createElement('img');
      image.src = '/api/editorial/media/guided-captures/' + encodeURIComponent(item.id) + '/content?captureRunId=' + encodeURIComponent(run.id);
      image.alt = 'Captura privada: ' + item.mission_title;
      image.loading = 'lazy';
      const details = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = item.mission_title + ' · captura ' + item.capture_order + ' · rodada ' + run.id.slice(0, 8);
      const meta = document.createElement('p');
      meta.textContent = new Date(item.created_at).toLocaleString() + ' · ' + Math.round(item.byte_size / 1024) + ' KB';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button danger';
      remove.textContent = 'Excluir da galeria central';
      remove.addEventListener('click', async () => {
        if (!window.confirm('Excluir permanentemente esta captura da galeria central privada?')) return;
        remove.disabled = true;
        try {
          const deletion = await apiJson('/api/editorial/media/guided-captures/' + encodeURIComponent(item.id) + '?captureRunId=' + encodeURIComponent(run.id), { method: 'DELETE' });
          status.textContent = deletion.missionProgressReset
            ? 'Captura central excluída e progresso desta rodada reiniciado. A cópia local deste dispositivo permanece guardada.'
            : 'Captura excluída da galeria central.';
          await loadCentralGallery(root, blogId, status);
        } catch (error) {
          remove.disabled = false;
          status.textContent = error.message;
        }
      });
      details.append(title, meta, remove);
      card.append(image, details);
      list.append(card);
    }
  }
  if (!total) list.textContent = 'Nenhuma captura foi enviada para a galeria central deste blog.';
  return { total };
}

async function persistCaptures(records) {
  const db = await openCaptureDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const record of records) store.put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Não foi possível atualizar as capturas locais.'));
      tx.onabort = () => reject(tx.error || new Error('A atualização das capturas locais foi cancelada.'));
    });
  } finally {
    db.close();
  }
}

async function markLocalCapturesImported(items, serverRunId) {
  await persistCaptures(items.map(item => ({
    ...item,
    centralImported: true,
    serverCaptureRunId: serverRunId
  })));
}

async function verifyCompletedRunCaptures(blogId, serverRunId, items) {
  const remote = await apiJson('/api/editorial/media/guided-captures?blogId=' +
    encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(serverRunId));
  const captures = remote.captures || [];
  const allPresent = items.every(item => item.digest && captures.some(capture =>
    capture.sha256 === item.digest &&
    capture.mission_id === item.missionId &&
    Number(capture.capture_order) === Number(item.order)
  ));
  if (!allPresent) throw new Error('completed_run_evidence_mismatch');
  await markLocalCapturesImported(items, serverRunId);
}

async function syncLocalToCentral(root, blogId, status, button) {
  button.disabled = true;
  try {
    const readiness = await apiJson('/api/editorial/media/guided-captures/readiness');
    if (!readiness.ready) {
      status.textContent = 'Armazenamento central ainda indisponível: ' + blockerMessage(readiness.blockers) + '. As capturas continuam guardadas localmente.';
      return;
    }
    const captures = await readCaptures(blogId);
    const eligible = captures.filter(item => item.captureRunId && item.architectureFingerprint && item.evidence && item.missionNextIndex && !item.centralImported);
    if (!eligible.length) {
      status.textContent = 'Não há capturas novas com conferência visual aprovada para enviar. Refaça e confirme uma missão para gerar evidências compatíveis.';
      return;
    }
    const groups = new Map();
    for (const item of eligible) {
      const key = item.captureRunId + ':' + item.architectureFingerprint + ':' + (item.serverCaptureRunId || 'new');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    if (!window.confirm('Enviar ' + eligible.length + ' captura(s), distribuídas em ' + groups.size + ' rodada(s), para a galeria central PRIVADA? O envio só ocorrerá após esta confirmação.')) return;
    const reconciliation = await apiJson('/api/editorial/media/guided-captures/reconcile', { method: 'POST' });
    if (reconciliation.reconciled) status.textContent = reconciliation.reconciled + ' envio(s) antigo(s) interrompido(s) foram reconciliados. Preparando o envio…';
    let sent = 0;
    for (const items of groups.values()) {
      const fingerprint = items[0].architectureFingerprint;
      const started = await apiJson('/api/editorial/media/guided-captures/runs', {
        method: 'POST',
        body: JSON.stringify({ blogId: String(blogId), architectureFingerprint: fingerprint, sourceCaptureRunId: items[0].captureRunId, resumeRunId: items[0].serverCaptureRunId || undefined })
      });
      const serverRunId = started.run.id;
      if (started.alreadyCompleted) {
        await verifyCompletedRunCaptures(blogId, serverRunId, items);
        sent += items.length;
        continue;
      }
      const progressByMission = new Map();
      for (const item of items) {
        const form = new FormData();
        form.append('file', item.blob, 'layout-' + item.order + '.webp');
        form.append('blogId', String(blogId));
        form.append('captureRunId', serverRunId);
        form.append('missionId', item.missionId);
        form.append('missionTitle', item.missionTitle || 'Área do Layout');
        form.append('order', String(item.order));
        form.append('architectureFingerprint', item.architectureFingerprint);
        form.append('evidence', JSON.stringify(item.evidence));
        try {
          await apiJson('/api/editorial/media/guided-captures', { method: 'POST', body: form });
          sent++;
        } catch (error) {
          if (!/duplicate/i.test(error.message)) throw error;
          const existing = await apiJson('/api/editorial/media/guided-captures?blogId=' +
            encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(serverRunId));
          const duplicateBelongsToThisRun = (existing.captures || []).some(capture =>
            capture.sha256 === item.digest &&
            capture.mission_id === item.missionId &&
            Number(capture.capture_order) === Number(item.order)
          );
          if (!duplicateBelongsToThisRun) throw error;
          sent++;
        }
        progressByMission.set(item.missionId, item);
        status.textContent = 'Enviando capturas privadas… ' + sent + ' de ' + eligible.length;
      }
      for (const [missionId, item] of progressByMission) {
        await apiJson('/api/editorial/media/guided-captures/progress', {
          method: 'PUT',
          body: JSON.stringify({
            blogId: String(blogId),
            captureRunId: serverRunId,
            missionId,
            architectureFingerprint: item.architectureFingerprint,
            evidence: item.evidence,
            nextIndex: item.missionNextIndex
          })
        });
      }
      await apiJson('/api/editorial/media/guided-captures/runs/' + encodeURIComponent(serverRunId) + '/complete', { method: 'POST' });
      await markLocalCapturesImported(items, serverRunId);
    }
    status.textContent = sent + ' captura(s) sincronizada(s) em ' + groups.size + ' rodada(s) na galeria central privada.';
    await loadCentralGallery(root, blogId, status);
  } catch (error) {
    status.textContent = /active_elsewhere_requires_resume/.test(error.message)
      ? 'Existe outra inspeção central ativa para este tema. Reabra o Layout e retome a inspeção indicada antes de sincronizar. Suas capturas locais continuam preservadas.'
      : 'Não foi possível sincronizar as capturas: ' + error.message + '. As cópias locais não foram apagadas.';
  } finally {
    button.disabled = false;
  }
}

function initCaptureLibrary() {
  const root = document.getElementById('guidedCaptureLibrary');
  if (!root) return;
  const status = root.querySelector('[data-saved-capture-status]');
  const refresh = root.querySelector('[data-refresh-saved-captures]');
  const centralStatus = root.querySelector('[data-central-capture-status]');
  const centralButton = root.querySelector('[data-sync-central-captures]');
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
      if (centralStatus && centralButton) {
        try {
          const readiness = await apiJson('/api/editorial/media/guided-captures/readiness');
          centralButton.disabled = !readiness.ready;
          centralStatus.textContent = readiness.ready
            ? 'Armazenamento central privado disponível. O envio só ocorre quando você tocar no botão e confirmar.'
            : 'Modo local: ' + blockerMessage(readiness.blockers) + '. Nenhuma imagem foi enviada.';
          if (readiness.ready) await loadCentralGallery(root, blogId, centralStatus);
        } catch {
          centralButton.disabled = true;
          centralStatus.textContent = 'Não foi possível verificar a galeria central. As capturas continuam somente neste navegador.';
        }
      }
    } catch {
      status.textContent = 'Não foi possível abrir a galeria local. Verifique se o navegador permite armazenamento neste site.';
    }
  };
  centralButton?.addEventListener('click', () => syncLocalToCentral(root, String(window.__selectedBloggerBlogId || ''), centralStatus, centralButton));
  refresh?.addEventListener('click', load);
  root.addEventListener('guided-capture-library:changed', load);
  window.addEventListener('blogger:selected-blog-changed', load);
  load();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCaptureLibrary, { once: true });
  else initCaptureLibrary();
}
