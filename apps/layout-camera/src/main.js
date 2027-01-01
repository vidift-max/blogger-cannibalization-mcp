import './style.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import { assessCaptureQuality } from './local-capture-quality.js';
import { canAcceptCaptureGrant, isValidRemoteControlSnapshot, evaluateRemoteControlSnapshot } from './capture-permission-guard.js';
import {
  createLayoutCameraSession,
  addLayoutMissionCapture,
  confirmLayoutMissionCaptures,
  reopenLayoutMissionAfterValidationError,
  getLayoutCameraSessionProgress,
  isValidLayoutCameraSession,
  recoverOrphanedLayoutCaptures
} from '../../../src/layout-camera-session.js';

const waitingMission = [
  { id: 'waiting-for-platform', title: 'Aguardando a plataforma', instruction: 'Abra a Câmera do Layout pelo botão da plataforma para receber as missões reais de inspeção visual.' }
];
const SESSION_KEY = 'blogger-layout-camera-session-v1';
const DB_NAME = 'blogger-layout-camera-captures';
const STORE_NAME = 'images';
const HANDOFF_KEY = 'blogger-layout-camera-handoff-v1';

let sessionRestoreWarning = false;
let session = restoreSession();
let handoff = restoreHandoff();
let handoffReady = false; // Restored metadata never restores the bearer token; require a fresh one-time code.
let uploadToken = '';
let stream = null;
let capturePaused = false;
let zoom = 1;
let captures = [];
let thumbnailUrls = [];
let database = null;
let closeApproved = false;
let closeRequestInFlight = false;
let pendingExtensionId = '';

const $ = (id) => document.getElementById(id);
const introScreen = $('intro-screen');
const cameraScreen = $('camera-screen');
const permissionState = $('permission-state');
const viewfinder = $('viewfinder');
const video = $('screen-video');
const canvas = $('capture-canvas');
const context = canvas.getContext('2d', { alpha: false });

function restoreSession() {
  try {
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (isValidLayoutCameraSession(parsed)) return parsed;
      sessionRestoreWarning = true;
    }
  } catch (error) {
    sessionRestoreWarning = true;
    console.warn('Não foi possível restaurar a sessão local:', error);
  }
  return createLayoutCameraSession(waitingMission, { sessionId: crypto.randomUUID() });
}

function restoreHandoff() {
  try {
    const saved = localStorage.getItem(HANDOFF_KEY);
    const parsed = saved ? JSON.parse(saved) : null;
    if (parsed?.version === 1 && /^[1-9]\d*$/.test(String(parsed.blogId)) &&
        /^[0-9a-f-]{36}$/i.test(String(parsed.serverCaptureRunId)) &&
        /^[a-f0-9]{64}$/.test(parsed.architectureFingerprint) &&
        Array.isArray(parsed.missions) && parsed.missions.length > 0) return parsed;
  } catch (error) {
    console.warn('Não foi possível restaurar os dados de integração:', error);
  }
  return null;
}

function decodeHandoffPayload(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 16000) {
    throw new Error('O pacote de missões está vazio ou ultrapassa o tamanho permitido.');
  }
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function applyHandoffUrl(rawUrl) {
  let parsedUrl;
  try { parsedUrl = new URL(rawUrl); } catch { return false; }
  if (parsedUrl.protocol !== 'blogger-layout-camera:') return false;
  if (parsedUrl.hostname === 'pair') {
    const extensionId = parsedUrl.searchParams.get('extensionId') || '';
    const nonce = parsedUrl.searchParams.get('nonce') || '';
    try {
      await invoke('register_companion_extension_pairing', { extensionId, nonce });
      introScreen.hidden = true;
      cameraScreen.hidden = false;
      pendingExtensionId = extensionId;
      $('approve-extension').disabled = false;
      $('deny-extension').disabled = false;
      $('deny-extension').textContent = 'Recusar';
      $('extension-pairing').hidden = false;
      $('extension-pairing-message').textContent = 'A extensão ' + extensionId + ' solicitou conexão para enviar somente o inventário de leitura do Layout. Autorize apenas se você iniciou essa conexão.';
      setStatus('Solicitação de conexão recebida. Confira e autorize a extensão nesta janela.');
      return true;
    } catch (error) {
      setStatus('A conexão da extensão foi recusada: ' + (error?.message || 'sessão indisponível'));
      return false;
    }
  }
  if (parsedUrl.hostname !== 'start') return false;
  // A new handoff attempt invalidates any previous in-memory grant first.
  // If this code is malformed, expired or already consumed, fail closed.
  handoffReady = false;
  uploadToken = '';
  try { await invoke('clear_companion_bridge_context'); } catch {}
  $('extension-pairing').hidden = true;
  pendingExtensionId = '';
  updateMissionUI();
  setStatus('Validando o novo código de conexão…');
  try {
    const payload = decodeHandoffPayload(parsedUrl.searchParams.get('payload') || '');
    if (payload?.version !== 2 || !/^[A-Za-z0-9_-]{40,64}$/.test(String(payload.handoffCode || '')) || !/^[0-9a-f-]{36}$/i.test(String(payload.sessionId)) ||
        !/^[1-9]\d*$/.test(String(payload.blogId)) ||
        !/^[0-9a-f-]{36}$/i.test(String(payload.serverCaptureRunId)) ||
        !/^[a-f0-9]{64}$/.test(String(payload.architectureFingerprint))) {
      throw new Error('Os dados recebidos da plataforma não passaram pela conferência de formato.');
    }
    const token = await invoke('exchange_companion_handoff_code', {
      code: String(payload.handoffCode),
      blogId: String(payload.blogId),
      captureRunId: String(payload.serverCaptureRunId),
      architectureFingerprint: String(payload.architectureFingerprint)
    });
    const missionResult = await invoke('fetch_companion_missions', {
      token,
      blogId: String(payload.blogId),
      captureRunId: String(payload.serverCaptureRunId),
      architectureFingerprint: String(payload.architectureFingerprint)
    });
    if (!Array.isArray(missionResult?.missions) || !missionResult.missions.length) {
      throw new Error('A plataforma não devolveu uma lista de missões válida.');
    }
    const safeMissions = missionResult.missions.map((mission, index) => {
      if (!/^[a-zA-Z0-9_-]{1,120}$/.test(String(mission?.id || '')) ||
          !String(mission?.title || '').trim() || String(mission.title).length > 180 ||
          !String(mission?.instruction || '').trim() || String(mission.instruction).length > 6000) {
        throw new Error('Uma das missões recebidas está incompleta ou inválida.');
      }
      return { id: String(mission.id), title: String(mission.title), instruction: String(mission.instruction), order: index };
    });
    const nextHandoff = {
      version: 1,
      sessionId: String(payload.sessionId),
      blogId: String(payload.blogId),
      serverCaptureRunId: String(payload.serverCaptureRunId),
      architectureFingerprint: String(payload.architectureFingerprint),
      missions: safeMissions,
      receivedAt: new Date().toISOString()
    };
    if (session.sessionId !== nextHandoff.sessionId || session.missions[0]?.id === 'waiting-for-platform') {
      session = createLayoutCameraSession(safeMissions, { sessionId: nextHandoff.sessionId });
    } else {
      const previousById = new Map(session.missions.map(item => [item.id, item]));
      const refreshed = createLayoutCameraSession(safeMissions, { sessionId: nextHandoff.sessionId });
      refreshed.missions = refreshed.missions.map(item => {
        const previous = previousById.get(item.id);
        return previous
          ? { ...item, ...previous, title: item.title, instruction: item.instruction, order: item.order }
          : item;
      });
      refreshed.currentMissionIndex = Math.min(session.currentMissionIndex, Math.max(0, refreshed.missions.length - 1));
      session = refreshed;
    }
    handoff = nextHandoff;
    uploadToken = token;
    handoffReady = true;
    remoteControlState = 'running';
    lastRemoteControlRevision = -1;
    try {
      await invoke('set_companion_bridge_context', {
        token,
        blogId: String(payload.blogId),
        captureRunId: String(payload.serverCaptureRunId),
        architectureFingerprint: String(payload.architectureFingerprint)
      });
      await invoke('start_companion_local_bridge');
      $('bridge-status').textContent = 'Ponte local disponível. Conecte a extensão pelo botão dela; a autorização será confirmada nesta janela.';
    } catch (bridgeError) {
      $('bridge-status').textContent = 'Ponte automática indisponível neste computador. A importação manual do JSON continua disponível.';
      console.warn('Ponte local não iniciada:', bridgeError?.message || bridgeError);
    }
    localStorage.setItem(HANDOFF_KEY, JSON.stringify(handoff));
    if (!persistSession()) {
      handoffReady = false;
      uploadToken = '';
      try { await invoke('clear_companion_bridge_context'); } catch {}
      return false;
    }
    updateMissionUI();
    introScreen.hidden = true;
    cameraScreen.hidden = false;
    void recoverSavedCaptures();
    setStatus('Agente ativado: missões recebidas. Siga a primeira orientação; toque em “Abrir câmera” para autorizar o compartilhamento de tela.');
    void pollRemoteControl();
    $('next-intro').disabled = false;
    return true;
  } catch (error) {
    setStatus('Não foi possível receber as missões: ' + (error?.message || 'dados inválidos'));
    console.error(error);
    return false;
  }
}

let controlPollInFlight = false;
let lastRemoteControlRevision = -1;
let remoteControlState = 'running';

async function pollRemoteControl() {
  if (!handoffReady || !uploadToken || controlPollInFlight) return;
  controlPollInFlight = true;
  try {
    const control = await invoke('poll_companion_control', { token: uploadToken });
    const decision = evaluateRemoteControlSnapshot(control, {
      lastRevision: lastRemoteControlRevision,
      currentState: remoteControlState
    });
    if (!decision.accepted) return;
    lastRemoteControlRevision = decision.revision;
    const previous = decision.previousState;
    remoteControlState = decision.state;
    if (control.state === 'paused') {
      if (stream) pauseCapture();
      else {
        capturePaused = true;
        $('open-camera').textContent = 'Retomar captura';
        $('camera-state-message').textContent = 'Pausado pela plataforma. A sessão e as capturas foram preservadas.';
        setStatus('A plataforma solicitou PAUSAR. Nenhuma nova captura será iniciada até a retomada.');
      }
    } else if (control.state === 'stopped') {
      stopCapture();
      capturePaused = true;
      handoffReady = false;
      uploadToken = '';
      try { await invoke('clear_companion_bridge_context'); } catch {}
      $('extension-pairing').hidden = true;
      pendingExtensionId = '';
      updateMissionUI();
      $('open-camera').disabled = true;
      setStatus('A plataforma enviou PARAR. A autorização remota foi encerrada; as capturas locais foram preservadas.');
    } else if (control.state === 'running' && previous === 'paused') {
      capturePaused = true;
      $('open-camera').disabled = false;
      $('open-camera').textContent = 'Retomar captura';
      $('camera-state-message').textContent = 'A plataforma retomou a missão. Autorize novamente a captura para continuar.';
      setStatus('A plataforma enviou RETOMAR. Por segurança, toque em “Retomar captura” para autorizar a tela novamente.');
    }
  } catch (error) {
    // Keep the last safe local state during a transient network failure.
    console.warn('Não foi possível consultar o controle remoto:', error?.message || error);
  } finally {
    controlPollInFlight = false;
  }
}

async function listenForPlatformHandoff() {
  try {
    const deepLink = await import('@tauri-apps/plugin-deep-link');
    const currentUrls = await deepLink.getCurrent();
    for (const url of currentUrls || []) await applyHandoffUrl(url);
    await deepLink.onOpenUrl(async urls => {
      for (const url of urls || []) await applyHandoffUrl(url);
    });
  } catch (error) {
    setStatus('A integração por link ainda não está disponível neste pacote. Abra o aplicativo pelo atalho da plataforma após instalar a versão atualizada.');
    console.warn('Deep link indisponível:', error);
  }
}

function persistSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return true;
  } catch (error) {
    setStatus('Não foi possível salvar o progresso local. Não feche o aplicativo.');
    console.error(error);
    return false;
  }
}

function openDatabase() {
  if (database) return Promise.resolve(database);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'captureId' });
    };
    request.onsuccess = () => { database = request.result; resolve(database); };
    request.onerror = () => reject(request.error);
  });
}

async function persistImage(captureId, blob, metadata) {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put({ captureId, blob, metadata });
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function listImageRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error);
  });
}

async function readImageRecord(captureId) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(captureId);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function markImageUploaded(captureId, remoteCaptureId) {
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(captureId);
    request.onsuccess = () => {
      const record = request.result;
      if (!record) return reject(new Error('A imagem local não foi encontrada depois do envio.'));
      record.metadata = { ...record.metadata, serverCaptureId: String(remoteCaptureId), uploadedAt: new Date().toISOString() };
      store.put(record);
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function uploadMissionCaptures(mission) {
  if (!uploadToken || !handoff?.serverCaptureRunId) {
    setStatus('As imagens continuam salvas neste dispositivo. Volte à plataforma e toque novamente em “Abrir aplicativo independente” para renovar a autorização temporária antes de enviar.');
    return false;
  }
  let uploaded = 0;
  for (let index = 0; index < mission.captures.length; index += 1) {
    if (remoteControlState !== 'running') {
      setStatus('O controle remoto interrompeu o envio. As capturas locais restantes foram preservadas.');
      return false;
    }
    const capture = mission.captures[index];
    const record = await readImageRecord(capture.captureId);
    if (!record?.blob) throw new Error('Uma captura local não foi encontrada. Nenhuma imagem foi apagada.');
    if (record.metadata?.serverCaptureId) continue;
    const imageBase64 = await blobToBase64(record.blob);
    const response = await invoke('upload_companion_capture', {
      token: uploadToken,
      blogId: handoff.blogId,
      captureRunId: handoff.serverCaptureRunId,
      missionId: mission.id,
      missionTitle: mission.title,
      order: index + 1,
      architectureFingerprint: handoff.architectureFingerprint,
      imageBase64
    });
    const remoteId = response?.capture?.id;
    if (!remoteId) throw new Error('O servidor não confirmou o registro de uma das imagens.');
    await markImageUploaded(capture.captureId, remoteId);
    const localCapture = captures.find(item => item.captureId === capture.captureId);
    if (localCapture) localCapture.metadata = { ...localCapture.metadata, serverCaptureId: String(remoteId) };
    uploaded += 1;
  }
  updateMissionUI();
  setStatus(uploaded
    ? uploaded + ' captura(s) enviada(s) à galeria privada da plataforma. As cópias locais foram preservadas.'
    : 'Todas as capturas desta missão já estavam na galeria privada da plataforma.');
  return true;
}

function currentMission() {
  return session.missions[session.currentMissionIndex] || null;
}

function setStatus(message) {
  $('mission-status').textContent = message;
}

function renderCaptureThumbnails() {
  const strip = $('capture-thumbnails');
  if (!strip) return;
  for (const url of thumbnailUrls) URL.revokeObjectURL(url);
  thumbnailUrls = [];
  strip.replaceChildren();
  const captureIds = new Set((currentMission()?.captures || []).map(item => item.captureId));
  const visibleCaptures = captures.filter(item => captureIds.has(item.captureId) && item.blob);
  visibleCaptures.forEach((capture, index) => {
    const tile = document.createElement('div');
    tile.className = 'capture-thumbnail';
    tile.setAttribute('role', 'listitem');
    const image = document.createElement('img');
    image.src = URL.createObjectURL(capture.blob);
    thumbnailUrls.push(image.src);
    image.alt = 'Prévia da captura ' + (index + 1);
    const title = document.createElement('span');
    title.textContent = 'Captura ' + (index + 1);
    const state = document.createElement('small');
    state.textContent = capture.metadata?.serverCaptureId ? 'Enviada' : 'Salva no aparelho';
    tile.append(image, title, state);
    strip.appendChild(tile);
  });
  strip.hidden = visibleCaptures.length === 0;
}

function updateMissionUI() {
  const mission = currentMission();
  if (mission) {
    $('mission-prompt').textContent = handoffReady ? mission.instruction : 'Aguardando as missões reais enviadas pela plataforma.';
  } else if (session.status === 'complete') {
    $('mission-prompt').textContent = 'Todas as áreas foram capturadas e aprovadas pela validação visual.';
  }
  const progress = getLayoutCameraSessionProgress(session);
  $('capture-count').textContent = progress.currentCaptureCount + (progress.currentCaptureCount === 1 ? ' captura' : ' capturas');
  $('confirm-area').disabled = !handoffReady || !mission || !progress.currentCaptureCount || progress.awaitingValidation;
  renderCaptureThumbnails();
}

async function startCapture() {
  if (remoteControlState !== 'running') {
    setStatus(remoteControlState === 'paused'
      ? 'A plataforma pausou esta inspeção. Aguarde RETOMAR antes de autorizar a captura.'
      : 'Esta inspeção foi parada pela plataforma. Gere uma nova autorização para iniciar outra sessão.');
    return;
  }
  if (!handoffReady) {
    setStatus('Primeiro abra a Câmera do Layout pelo botão da plataforma para receber as missões reais.');
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    setStatus('Este ambiente não oferece captura de tela. Abra o aplicativo em um desktop compatível.');
    return;
  }
  let grantedStream = null;
  try {
    grantedStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 30 } },
      audio: false
    });
    // Re-read server control after the OS prompt: a local poll may be stale.
    const latestControl = await invoke('poll_companion_control', { token: uploadToken });
    if (!isValidRemoteControlSnapshot(latestControl)) {
      throw new Error('Não foi possível confirmar o estado remoto da inspeção.');
    }
    remoteControlState = latestControl.state;
    // Leave revision for the regular poller so it can also update pause/stop UI.
    // Remote PAUSE/STOP can arrive while the OS permission dialog is open.
    if (!canAcceptCaptureGrant({ remoteControlState, handoffReady })) {
      grantedStream.getTracks().forEach(track => track.stop());
      setStatus(remoteControlState === 'paused'
        ? 'A plataforma pausou durante a autorização. A captura foi encerrada; aguarde RETOMAR.'
        : 'A plataforma parou a inspeção. A captura foi encerrada sem iniciar.');
      return;
    }
    stream = grantedStream;
    video.srcObject = stream;
    await video.play();
    capturePaused = false;
    $('open-camera').textContent = 'Abrir câmera';
    $('camera-state-message').textContent = 'A sessão fica preservada quando você pausa ou fecha o aplicativo.';
    permissionState.hidden = true;
    viewfinder.hidden = false;
    $('mission-footer').hidden = false;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      setStatus('A captura de tela foi encerrada pelo sistema. Você pode autorizar novamente.');
      stopCapture();
    });
    setStatus('Modo manual ativo. Navegue no Blogger e capture uma área por vez.');
  } catch (error) {
    grantedStream?.getTracks().forEach(track => track.stop());
    setStatus(error?.name === 'NotAllowedError'
      ? 'Permissão de captura cancelada. Nenhuma imagem foi registrada.'
      : 'Não foi possível confirmar a autorização ou iniciar a captura: ' + (error?.message || 'erro desconhecido'));
  }
}

function stopCapture() {
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  video.srcObject = null;
  viewfinder.hidden = true;
  permissionState.hidden = false;
  $('mission-footer').hidden = true;
}

function pauseCapture() {
  if (!stream) {
    setStatus('A captura já está pausada. A sessão e as imagens continuam preservadas.');
    return;
  }
  if (!persistSession()) return;
  capturePaused = true;
  stopCapture();
  $('open-camera').textContent = 'Retomar captura';
  $('camera-state-message').textContent = 'Captura pausada. A missão e todas as imagens foram preservadas. Toque em Retomar captura para autorizar a tela novamente.';
}

async function takeCapture() {
  if (remoteControlState !== 'running') {
    setStatus('A captura está bloqueada pelo controle remoto da plataforma.');
    return;
  }
  if (capturePaused) {
    setStatus('A captura está pausada. Retome a câmera antes de fazer outra imagem.');
    return;
  }
  if (!handoffReady || !currentMission()) {
    setStatus('A câmera ainda não recebeu uma missão válida da plataforma.');
    return;
  }
  if (!stream || !video.videoWidth || !video.videoHeight) {
    setStatus('Aguarde a imagem da tela aparecer antes de capturar.');
    return;
  }
  const scale = Math.min(1, 1920 / video.videoWidth, 1920 / video.videoHeight);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  if (zoom >= 1) {
    const sourceWidth = video.videoWidth / zoom;
    const sourceHeight = video.videoHeight / zoom;
    const sourceX = (video.videoWidth - sourceWidth) / 2;
    const sourceY = (video.videoHeight - sourceHeight) / 2;
    context.drawImage(video, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
  } else {
    context.fillStyle = '#080b10';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const targetWidth = canvas.width * zoom;
    const targetHeight = canvas.height * zoom;
    context.drawImage(video, (canvas.width - targetWidth) / 2, (canvas.height - targetHeight) / 2, targetWidth, targetHeight);
  }
  let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.84));
  if (blob?.size > 5 * 1024 * 1024) {
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.68));
  }
  if (!blob) {
    setStatus('A imagem não pôde ser criada. Tente novamente.');
    return;
  }
  if (canvas.width < 800 || canvas.height < 450 || blob.size > 5 * 1024 * 1024) {
    setStatus('Esta tela não atende ao tamanho mínimo ou a imagem continua acima de 5 MB. A captura não foi contabilizada; ajuste a janela ou o enquadramento e tente novamente.');
    return;
  }
  let quality;
  try {
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 64;
    sampleCanvas.height = 36;
    const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true });
    sampleContext.drawImage(canvas, 0, 0, sampleCanvas.width, sampleCanvas.height);
    quality = assessCaptureQuality({
      width: canvas.width,
      height: canvas.height,
      pixels: sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data,
      fileSize: blob.size
    });
  } catch {
    quality = { usable: false, warnings: ['pré-análise local indisponível nesta captura'] };
  }
  const captureId = crypto.randomUUID();
  const metadata = {
    contentType: blob.type || 'image/webp',
    width: canvas.width,
    height: canvas.height,
    quality,
    sessionId: session.sessionId,
    missionId: currentMission().id,
    createdAt: new Date().toISOString()
  };
  try {
    await persistImage(captureId, blob, metadata);
    session = addLayoutMissionCapture(session, currentMission().id, { captureId, ...metadata });
    captures.push({ captureId, blob, metadata });
    if (!persistSession()) {
      setStatus('A imagem foi salva localmente, mas o progresso da missão não foi confirmado. Não feche o aplicativo; tente novamente após liberar espaço.');
      return;
    }
    updateMissionUI();
    setStatus(quality.warnings.length
      ? 'Captura salva localmente. Atenção: ' + quality.warnings.join(', ') + '. Confira a imagem e, se necessário, capture novamente. A pré-análise não aprova a missão.'
      : 'Captura salva localmente. Pré-análise técnica sem alertas; isso não confirma cobertura da missão. Você pode continuar capturando esta área.');
  } catch (error) {
    setStatus('Falha ao salvar a captura localmente. A imagem não foi contabilizada.');
    console.error(error);
  }
}

async function recoverSavedCaptures() {
  try {
    const records = await listImageRecords();
    captures = records;
    const result = recoverOrphanedLayoutCaptures(session, records);
    if (!result.recovered.length) {
      updateMissionUI();
      return;
    }
    session = result.session;
    if (!persistSession()) return;
    updateMissionUI();
    setStatus(result.recovered.length + ' captura(s) local(is) recuperada(s) após interrupção. Nenhuma imagem anterior foi apagada; confira a missão antes de continuar.');
  } catch (error) {
    setStatus('Não foi possível conferir as capturas locais recuperáveis. Os arquivos permanecem preservados: ' + (error?.message || 'erro desconhecido'));
  }
}

function changeZoom(delta) {
  zoom = Math.min(2.5, Math.max(0.5, Number((zoom + delta).toFixed(2))));
  video.style.transform = 'scale(' + zoom + ')';
  $('zoom-level').textContent = Math.round(zoom * 100) + '%';
}

async function importLayoutObservation(file) {
  if (!handoffReady || !uploadToken || !handoff) {
    setStatus('Conecte novamente esta inspeção pela plataforma antes de importar o diagnóstico.');
    return;
  }
  if (!file || file.size < 2 || file.size > 96 * 1024) {
    setStatus('O arquivo selecionado está vazio ou ultrapassa 96 KiB. Nenhum dado foi enviado.');
    return;
  }
  try {
    const observation = JSON.parse(await file.text());
    if (remoteControlState !== 'running') {
      setStatus('A inspeção está pausada ou parada. O diagnóstico não será enviado.');
      return;
    }
    const result = await invoke('upload_companion_observation', {
      token: uploadToken,
      blogId: handoff.blogId,
      captureRunId: handoff.serverCaptureRunId,
      architectureFingerprint: handoff.architectureFingerprint,
      observation
    });
    if (result?.accepted !== true || !result?.observationId) {
      throw new Error('A plataforma não confirmou o recebimento do diagnóstico.');
    }
    setStatus('Diagnóstico estrutural recebido e armazenado na área privada desta inspeção. Elementos incluídos: ' +
      String(result.included ?? '—') + '. O inventário não executou cliques nem alterou o Blogger.');
  } catch (error) {
    setStatus('Não foi possível importar o diagnóstico: ' + (error?.message || 'arquivo inválido') +
      '. O arquivo original permanece no dispositivo.');
  }
}

async function openBlogger() {
  try {
    if (!handoffReady || !handoff?.blogId) throw new Error('A plataforma ainda não enviou o blog selecionado.');
    await openUrl('https://www.blogger.com/blog/layout/' + encodeURIComponent(handoff.blogId));
    setStatus('Blogger aberto no navegador padrão. Volte para esta câmera para continuar as capturas.');
  } catch (error) {
    setStatus('Não foi possível abrir o Blogger: ' + (error?.message || 'erro desconhecido'));
  }
}

async function confirmArea() {
  const mission = currentMission();
  if (!mission) return;
  try {
    session = confirmLayoutMissionCaptures(session, mission.id);
    if (!persistSession()) {
      setStatus('A confirmação não pôde ser salva. As imagens permanecem no dispositivo; libere espaço e confirme novamente.');
      return;
    }
    setStatus('Capturas confirmadas. Enviando cópias à galeria privada da plataforma…');
    const sent = await uploadMissionCaptures(mission);
    if (!sent) return;
    setStatus('Capturas enviadas à galeria privada. A validação visual local e gratuita ainda não está integrada; esta missão permanece aberta e nenhuma API paga será chamada.');
    return;
  } catch (error) {
    const message = String(error?.message || error);
    const current = session.missions[session.currentMissionIndex];
    if (current?.id === mission.id && current.status === 'validating') {
      session = reopenLayoutMissionAfterValidationError(session, mission.id);
      persistSession();
    }
    setStatus('O envio das capturas não foi concluído: ' + message + '. As cópias locais foram preservadas; a missão continua aberta. Nenhuma API paga foi chamada.');
    updateMissionUI();
  }
}

async function closeApp({ automatic = false } = {}) {
  if (closeRequestInFlight) return;
  closeRequestInFlight = true;
  const hasImages = session.missions.some(mission => mission.captures.length > 0);
  if (hasImages && !persistSession()) { closeRequestInFlight = false; return; }
  const message = hasImages
    ? 'As capturas e o progresso foram salvos neste dispositivo. Deseja fechar o aplicativo?'
    : 'Deseja fechar o aplicativo de câmera?';
  if (!automatic && !window.confirm(message)) { closeRequestInFlight = false; return; }
  stopCapture();
  try { await invoke('clear_companion_bridge_context'); } catch {}
  closeApproved = true;
  try {
    await getCurrentWindow().close();
  } catch {
    closeRequestInFlight = false;
    closeApproved = false;
    window.close();
  }
}

async function installNativeCloseGuard() {
  try {
    await getCurrentWindow().onCloseRequested(async event => {
      if (closeApproved) return;
      event.preventDefault();
      await closeApp();
    });
  } catch (error) {
    setStatus('Aviso: não foi possível ativar a proteção do botão X do sistema. ' + (error?.message || ''));
  }
}

$('next-intro').addEventListener('click', () => {
  if (!handoffReady) {
    setStatus('Aguardando o envio das missões reais pela plataforma. Abra a câmera pelo botão de integração.');
    return;
  }
  introScreen.hidden = true;
  cameraScreen.hidden = false;
});
$('open-camera').addEventListener('click', startCapture);
$('import-observation').addEventListener('click', () => $('observation-file').click());
$('approve-extension').addEventListener('click', async () => {
  if (!pendingExtensionId) return;
  $('approve-extension').disabled = true;
  try {
    await invoke('approve_companion_extension_pairing', { extensionId: pendingExtensionId });
    $('extension-pairing-message').textContent = 'Extensão autorizada para esta inspeção. Volte à extensão e toque em “Enviar diagnóstico ao Companion”.';
    $('deny-extension').textContent = 'Desconectar extensão';
    setStatus('Conexão local autorizada. O token da plataforma continua somente no Companion.');
  } catch (error) {
    $('extension-pairing-message').textContent = 'Não foi possível autorizar: ' + (error?.message || 'solicitação expirada');
    $('approve-extension').disabled = false;
  }
});
$('deny-extension').addEventListener('click', async () => {
  if (!pendingExtensionId) return;
  try { await invoke('deny_companion_extension_pairing', { extensionId: pendingExtensionId }); } catch {}
  pendingExtensionId = '';
  $('extension-pairing').hidden = true;
  setStatus('Conexão local da extensão encerrada.');
});
$('observation-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  await importLayoutObservation(file);
  event.target.value = '';
});
$('pause-camera').addEventListener('click', pauseCapture);
$('shutter').addEventListener('click', takeCapture);
$('zoom-in').addEventListener('click', () => changeZoom(0.1));
$('zoom-out').addEventListener('click', () => changeZoom(-0.1));
$('confirm-area').addEventListener('click', confirmArea);
$('open-blogger').addEventListener('click', openBlogger);
async function minimizeApp() {
  try {
    // Stop screen sharing before minimizing; the local mission and captures remain saved.
    if (stream) pauseCapture();
    setStatus('Aplicativo minimizado. A sessão e as capturas permanecem preservadas; nenhuma ação automática será executada enquanto estiver minimizado.');
    await getCurrentWindow().minimize();
  } catch (error) {
    setStatus('Não foi possível minimizar a janela: ' + (error?.message || 'erro desconhecido'));
  }
}

async function toggleWindowSize() {
  try {
    const appWindow = getCurrentWindow();
    if (await appWindow.isMaximized()) await appWindow.unmaximize();
    else await appWindow.maximize();
  } catch (error) {
    setStatus('Não foi possível ampliar ou restaurar a janela: ' + (error?.message || 'erro desconhecido'));
  }
}

$('minimize-app').addEventListener('click', minimizeApp);
$('maximize-app').addEventListener('click', toggleWindowSize);
$('close-app').addEventListener('click', closeApp);

updateMissionUI();
void recoverSavedCaptures();
if (sessionRestoreWarning) setStatus('A sessão salva tinha dados inconsistentes. O arquivo original foi preservado; nenhuma captura foi apagada. Reabra a missão pela plataforma para recuperar a sessão com segurança.');
void installNativeCloseGuard();
listenForPlatformHandoff();
setInterval(() => { void pollRemoteControl(); }, 2000);
