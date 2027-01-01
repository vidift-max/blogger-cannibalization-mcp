import { buildEvidenceZip } from './layout-evidence-export.js';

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

async function readRunRecords(blogId, captureRunId) {
  const db = await openCaptureDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result || []).filter(item =>
        item && item.blogId === String(blogId) && item.captureRunId === captureRunId
      ));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function sha256Blob(blob) {
  if (!globalThis.crypto?.subtle) throw new Error('Este navegador não oferece validação SHA-256. Abra a plataforma em HTTPS atualizado e tente novamente.');
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

function safeFilePart(value) {
  return String(value || 'area').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'area';
}

async function downloadRunArchive(blogId, captureRunId, expectedCaptures, status, button) {
  button.disabled = true;
  const previousLink = button.parentElement.querySelector('[data-local-run-download]');
  if (previousLink) {
    URL.revokeObjectURL(previousLink.href);
    previousLink.remove();
  }
  try {
    const records = await readRunRecords(blogId, captureRunId);
    const captures = records.filter(item => item.blob instanceof Blob && item.kind !== 'report')
      .sort((a, b) => String(a.missionId).localeCompare(String(b.missionId)) || Number(a.order) - Number(b.order));
    if (!captures.length || captures.length !== expectedCaptures.length) {
      throw new Error('A galeria local mudou durante a exportação. Atualize a galeria e tente novamente.');
    }
    const entries = [];
    const manifestCaptures = [];
    for (let index = 0; index < captures.length; index++) {
      const item = captures[index];
      if (item.blogId !== String(blogId) || item.captureRunId !== captureRunId) {
        throw new Error('Foi encontrada uma captura fora da inspeção selecionada. O pacote não foi criado.');
      }
      const digest = await sha256Blob(item.blob);
      if (item.digest && item.digest !== digest) throw new Error('Uma captura não passou na conferência de integridade. O pacote não foi criado.');
      const path = 'capturas/' + String(index + 1).padStart(3, '0') + '-' +
        safeFilePart(item.missionId) + '-' + Number(item.order || 1) + '.webp';
      entries.push({ name: path, data: item.blob });
      manifestCaptures.push({
        file: path,
        sha256: digest,
        missionId: item.missionId || null,
        missionTitle: item.missionTitle || null,
        focusId: item.focusId || null,
        focusTitle: item.focusTitle || null,
        order: Number(item.order || 1),
        capturedAt: item.capturedAt || null,
        width: item.width || null,
        height: item.height || null,
        bytes: item.blob.size,
        evidence: item.evidence || {},
        architectureFingerprint: item.architectureFingerprint || null
      });
    }
    const report = records.find(item => item.kind === 'report' && typeof item.reportText === 'string');
    const manifest = {
      format: 'blogger-seo-intelligence-layout-evidence',
      version: 1,
      exportedAt: new Date().toISOString(),
      source: 'cópia local deste navegador; nenhum arquivo foi enviado para armazenamento permanente pela exportação',
      blogId: String(blogId),
      captureRunId,
      captureCount: manifestCaptures.length,
      reportIncluded: Boolean(report),
      captures: manifestCaptures
    };
    entries.unshift({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
    if (report) entries.push({ name: 'relatorio-layout.txt', data: report.reportText });
    const archive = await buildEvidenceZip(entries);
    if (!archive.size) throw new Error('O pacote gerado está vazio. Nenhum arquivo foi baixado.');
    const url = URL.createObjectURL(archive);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'layout-' + safeFilePart(blogId) + '-' + captureRunId.slice(0, 8) + '.zip';
    link.className = 'button secondary';
    link.textContent = 'Baixar arquivo ZIP agora';
    link.dataset.localRunDownload = 'true';
    link.addEventListener('click', () => {
      status.textContent = 'Download solicitado. Confira se o ZIP foi salvo e abre corretamente. As cópias locais e centrais continuam preservadas.';
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, { once: true });
    button.insertAdjacentElement('afterend', link);
    status.textContent = 'Pacote ZIP preparado com ' + captures.length + ' captura(s)' +
      (report ? ' e o relatório textual.' : ' e o manifesto. O relatório textual não estava guardado nesta inspeção.') +
      ' Toque em “Baixar arquivo ZIP agora” para iniciar o download. As cópias locais e centrais não foram apagadas.';
  } catch (error) {
    status.textContent = 'Não foi possível exportar esta inspeção: ' + error.message + ' Nenhuma captura foi apagada.';
  } finally {
    button.disabled = false;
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
  const runGroups = new Map();
  for (const item of captures) {
    if (!item.captureRunId) continue;
    if (!runGroups.has(item.captureRunId)) runGroups.set(item.captureRunId, []);
    runGroups.get(item.captureRunId).push(item);
  }
  for (const [runId, items] of runGroups) {
    const exportCard = document.createElement('article');
    exportCard.className = 'saved-capture-run-export';
    exportCard.style.cssText = 'display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;border:1px solid #d0d5dd;border-radius:10px;padding:12px;margin:10px 0;background:#fff';
    const description = document.createElement('p');
    description.textContent = 'Inspeção ' + runId.slice(0, 8) + ' · ' + items.length + ' captura(s). Baixe um pacote com imagens, manifesto, conferência visual e relatório textual quando disponível.';
    const exportButton = document.createElement('button');
    exportButton.type = 'button';
    exportButton.className = 'button secondary';
    exportButton.textContent = 'Baixar pacote desta inspeção';
    exportButton.addEventListener('click', () => downloadRunArchive(items[0].blogId, runId, items, status, exportButton));
    exportCard.append(description, exportButton);
    list.append(exportCard);
  }
  const legacyCount = captures.filter(item => !item.captureRunId).length;
  if (legacyCount) {
    const legacy = document.createElement('p');
    legacy.className = 'muted';
    legacy.textContent = legacyCount + ' captura(s) antigas não têm identificação segura de rodada e, por isso, não entram em um pacote de inspeção específico.';
    list.append(legacy);
  }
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

async function downloadCentralRunArchive(blogId, run, captures, status, button) {
  button.disabled = true;
  button.dataset.exportRequested = 'false';
  const deleteButtonAtStart = button.parentElement.querySelector('[data-delete-central-run]');
  if (deleteButtonAtStart) deleteButtonAtStart.disabled = true;
  const staleDownload = button.parentElement.querySelector('[data-central-run-download]');
  if (staleDownload) {
    URL.revokeObjectURL(staleDownload.href);
    staleDownload.remove();
  }
  try {
    if (!run?.id || !Array.isArray(captures) || !captures.length) throw new Error('Esta inspeção não possui capturas disponíveis.');
    const entries = [];
    const manifestCaptures = [];
    for (let index = 0; index < captures.length; index++) {
      const item = captures[index];
      if (!item.id || String(item.blog_id) !== String(blogId)) {
        throw new Error('A galeria retornou uma captura sem identificação ou de outro blog. O pacote foi cancelado.');
      }
      const url = '/api/editorial/media/guided-captures/' + encodeURIComponent(item.id) +
        '/content?captureRunId=' + encodeURIComponent(run.id);
      const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível baixar a captura ' + (index + 1) + ' da inspeção central.');
      const blob = await response.blob();
      if (!blob.size) throw new Error('Uma captura central foi recebida vazia. O pacote foi cancelado.');
      const digest = await sha256Blob(blob);
      if (!/^[a-f0-9]{64}$/.test(String(item.sha256 || '')) || item.sha256 !== digest) {
        throw new Error('A captura ' + (index + 1) + ' não passou na conferência SHA-256. O pacote não será liberado para exclusão.');
      }
      const path = 'capturas/' + String(index + 1).padStart(3, '0') + '-' +
        safeFilePart(item.mission_id) + '-' + Number(item.capture_order || 1) + '.webp';
      entries.push({ name: path, data: blob });
      manifestCaptures.push({
        file: path,
        captureId: item.id,
        sha256: digest,
        missionId: item.mission_id || null,
        missionTitle: item.mission_title || null,
        order: Number(item.capture_order || 1),
        createdAt: item.created_at || null,
        bytes: blob.size
      });
    }
    const manifest = {
      format: 'blogger-seo-intelligence-layout-evidence',
      version: 1,
      exportedAt: new Date().toISOString(),
      source: 'galeria central privada; exportação feita no navegador do usuário',
      blogId: String(blogId),
      captureRunId: run.id,
      captureCount: manifestCaptures.length,
      captures: manifestCaptures
    };
    entries.unshift({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
    const archive = await buildEvidenceZip(entries);
    if (!archive.size) throw new Error('O pacote ZIP está vazio.');
    const url = URL.createObjectURL(archive);
    const oldLink = button.parentElement.querySelector('[data-central-run-download]');
    if (oldLink) {
      URL.revokeObjectURL(oldLink.href);
      oldLink.remove();
    }
    const link = document.createElement('a');
    link.href = url;
    link.download = 'layout-central-' + safeFilePart(blogId) + '-' + run.id.slice(0, 8) + '.zip';
    link.className = 'button secondary';
    link.textContent = 'Baixar arquivo ZIP agora';
    link.dataset.centralRunDownload = 'true';
    link.addEventListener('click', () => {
      button.dataset.exportRequested = 'true';
      const deleteButton = button.parentElement.querySelector('[data-delete-central-run]');
      if (deleteButton && run.status === 'completed') deleteButton.disabled = false;
      status.textContent = 'Download solicitado. Só confirme a exclusão central depois de verificar que o ZIP foi salvo e abre corretamente.';
    });
    button.insertAdjacentElement('afterend', link);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    button.dataset.exportRequested = 'false';
    status.textContent = 'Pacote central preparado com ' + captures.length + ' captura(s), manifesto e SHA-256. Toque em “Baixar arquivo ZIP agora”. As imagens centrais continuam guardadas até uma confirmação separada.';
  } catch (error) {
    button.dataset.exportRequested = 'false';
    status.textContent = 'Exportação central não concluída: ' + error.message + ' Nenhuma captura central foi apagada.';
  } finally {
    button.disabled = false;
  }
}

async function deleteCentralRunAfterExport(root, blogId, run, captures, status, button) {
  if (run?.status !== 'completed') {
    status.textContent = 'Esta inspeção ainda está ativa. A exclusão de evidências ativas é bloqueada.';
    return;
  }
  if (button.dataset.exportRequested !== 'true') {
    status.textContent = 'Antes de excluir, gere o pacote ZIP desta inspeção.';
    return;
  }
  const confirmed = window.confirm(
    'Confirme somente se você já salvou e consegue abrir o arquivo ZIP desta inspeção. ' +
    'Isso excluirá da galeria central privada as ' + captures.length +
    ' captura(s) listadas. As cópias locais deste dispositivo não serão apagadas. Deseja continuar?'
  );
  if (!confirmed) return;
  button.disabled = true;
  let deleted = 0;
  try {
    for (const item of captures) {
      await apiJson('/api/editorial/media/guided-captures/' + encodeURIComponent(item.id) +
        '?captureRunId=' + encodeURIComponent(run.id), { method: 'DELETE' });
      deleted++;
      status.textContent = 'Exclusão central confirmada pelo usuário… ' + deleted + ' de ' + captures.length;
    }
    status.textContent = deleted + ' captura(s) removida(s) da galeria central. O relatório textual e as cópias locais deste dispositivo não foram apagados.';
    await loadCentralGallery(root, blogId, status);
  } catch (error) {
    status.textContent = 'A exclusão central ficou parcialmente pendente (' + deleted + ' de ' + captures.length +
      '). Não foi declarado sucesso total. Atualize a galeria e tente novamente para as capturas restantes. Detalhe: ' + error.message;
    try { await loadCentralGallery(root, blogId, status); } catch {}
  } finally {
    button.disabled = false;
  }
}

async function retryPendingCentralDelete(root, blogId, run, item, status, button) {
  if (run?.status !== 'completed' || item?.status !== 'deleting') {
    status.textContent = 'A tentativa de recuperação só é permitida para uma captura pendente de uma inspeção concluída.';
    return;
  }
  if (!window.confirm('Esta captura já está marcada como exclusão pendente. A tentativa anterior foi interrompida. Confirma que deseja tentar concluir a remoção segura do objeto e do registro?')) return;
  button.disabled = true;
  try {
    await apiJson('/api/editorial/media/guided-captures/' + encodeURIComponent(item.id) +
      '?captureRunId=' + encodeURIComponent(run.id), { method: 'DELETE' });
    status.textContent = 'Exclusão pendente reconciliada. Atualizando a galeria…';
    await loadCentralGallery(root, blogId, status);
  } catch (error) {
    button.disabled = false;
    status.textContent = 'A exclusão continua pendente. Nenhum sucesso foi declarado. Tente novamente depois. Detalhe: ' + error.message;
  }
}

async function loadCentralGallery(root, blogId, status) {
  const list = root.querySelector('[data-central-capture-list]');
  list.replaceChildren();
  const history = await apiJson('/api/editorial/media/guided-captures/runs?blogId=' + encodeURIComponent(blogId));
  let total = 0;
  for (const run of history.runs || []) {
    const data = await apiJson('/api/editorial/media/guided-captures?blogId=' + encodeURIComponent(blogId) + '&captureRunId=' + encodeURIComponent(run.id));
    const runCaptures = data.captures || [];
    const readyCaptures = runCaptures.filter(item => item.status === 'ready');
    const pendingCaptures = runCaptures.filter(item => item.status === 'deleting');
    total += pendingCaptures.length;
    if (readyCaptures.length || pendingCaptures.length) {
      const runActions = document.createElement('article');
      runActions.className = 'saved-capture-run-export';
      runActions.style.cssText = 'display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;border:1px solid #d0d5dd;border-radius:10px;padding:12px;margin:10px 0;background:#fff';
      const runDescription = document.createElement('p');
      runDescription.textContent = 'Inspeção central ' + run.id.slice(0, 8) + ' · ' +
        readyCaptures.length + ' captura(s) disponível(is) · ' + pendingCaptures.length + ' exclusão(ões) pendente(s).';
      const exportButton = document.createElement('button');
      exportButton.type = 'button';
      exportButton.className = 'button secondary';
      exportButton.textContent = 'Baixar pacote da inspeção central';
      exportButton.dataset.exportRequested = 'false';
      exportButton.disabled = !readyCaptures.length || pendingCaptures.length > 0;
      exportButton.title = pendingCaptures.length
        ? 'Resolva as exclusões pendentes antes de gerar um novo pacote completo.'
        : 'Prepara um ZIP com as capturas disponíveis desta inspeção.';
      exportButton.addEventListener('click', () => downloadCentralRunArchive(blogId, run, readyCaptures, status, exportButton));
      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'button danger';
      deleteButton.textContent = run.status === 'completed'
        ? 'Excluir imagens centrais após salvar ZIP'
        : 'Inspeção ativa — exclusão bloqueada';
      deleteButton.disabled = run.status !== 'completed' || !readyCaptures.length || pendingCaptures.length > 0;
      deleteButton.dataset.deleteCentralRun = 'true';
      deleteButton.title = run.status === 'completed'
        ? 'Disponível somente após exportar o pacote e confirmar que ele foi salvo.'
        : 'Inspeções ativas não podem ser excluídas pela rotina de retenção.';
      deleteButton.addEventListener('click', () => deleteCentralRunAfterExport(root, blogId, run, readyCaptures, status, deleteButton));
      runActions.append(runDescription, exportButton, deleteButton);
      list.append(runActions);
    }
    for (const item of pendingCaptures) {
      const pendingCard = document.createElement('article');
      pendingCard.className = 'saved-capture-item';
      const pendingDetails = document.createElement('div');
      const pendingTitle = document.createElement('strong');
      pendingTitle.textContent = (item.mission_title || 'Captura') + ' · exclusão pendente';
      const pendingMeta = document.createElement('p');
      pendingMeta.textContent = 'A remoção do objeto ou a finalização do registro precisa ser reconciliada. A captura não é apresentada como excluída.';
      const retryButton = document.createElement('button');
      retryButton.type = 'button';
      retryButton.className = 'button secondary';
      retryButton.textContent = 'Tentar concluir exclusão pendente';
      retryButton.disabled = run.status !== 'completed';
      retryButton.addEventListener('click', () => retryPendingCentralDelete(root, blogId, run, item, status, retryButton));
      pendingDetails.append(pendingTitle, pendingMeta, retryButton);
      pendingCard.append(pendingDetails);
      list.append(pendingCard);
    }
    for (const item of readyCaptures) {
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
      details.append(title, meta);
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
  window.addEventListener('guided-capture:export-current-run', async event => {
    const detail = event.detail || {};
    const blogId = String(detail.blogId || '');
    const captureRunId = String(detail.captureRunId || '');
    const button = detail.button;
    const status = detail.status;
    if (!blogId || !captureRunId || !button || !status) return;
    try {
      const records = await readRunRecords(blogId, captureRunId);
      const expectedCaptures = records.filter(item => item && item.blob instanceof Blob && item.kind !== 'report');
      await downloadRunArchive(blogId, captureRunId, expectedCaptures, status, button);
    } catch (error) {
      status.textContent = 'Não foi possível preparar o ZIP desta inspeção: ' + error.message + '. Nenhuma captura foi apagada.';
    }
  });
  window.addEventListener('blogger:selected-blog-changed', load);
  load();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCaptureLibrary, { once: true });
  else initCaptureLibrary();
}
