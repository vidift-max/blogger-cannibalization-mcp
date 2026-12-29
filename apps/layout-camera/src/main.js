import './style.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  createLayoutCameraSession,
  addLayoutMissionCapture,
  confirmLayoutMissionCaptures,
  getLayoutCameraSessionProgress
} from '../../../src/layout-camera-session.js';

const missions = [
  { id: 'overview', title: 'Layout inteiro', instruction: 'Etapa 1 — Capture o Layout inteiro, incluindo a parte superior e inferior.' },
  { id: 'header', title: 'Cabeçalho', instruction: 'Etapa 2 — Abra o cabeçalho e capture toda a área, de cima até embaixo.' },
  { id: 'gadgets', title: 'Gadgets', instruction: 'Etapa 3 — Abra cada Gadget e capture todas as partes necessárias.' }
];
const SESSION_KEY = 'blogger-layout-camera-session-v1';
const DB_NAME = 'blogger-layout-camera-captures';
const STORE_NAME = 'images';

let session = restoreSession();
let stream = null;
let zoom = 1;
let captures = [];
let database = null;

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
      if (parsed?.version === 1 && Array.isArray(parsed.missions)) return parsed;
    }
  } catch (error) {
    console.warn('Não foi possível restaurar a sessão local:', error);
  }
  return createLayoutCameraSession(missions, { sessionId: crypto.randomUUID() });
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

function currentMission() {
  return session.missions[session.currentMissionIndex] || null;
}

function setStatus(message) {
  $('mission-status').textContent = message;
}

function updateMissionUI() {
  const mission = currentMission();
  if (mission) $('mission-prompt').textContent = mission.instruction;
  const progress = getLayoutCameraSessionProgress(session);
  $('capture-count').textContent = progress.currentCaptureCount + (progress.currentCaptureCount === 1 ? ' captura' : ' capturas');
  $('confirm-area').disabled = !progress.currentCaptureCount;
  persistSession();
}

async function startCapture() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    setStatus('Este ambiente não oferece captura de tela. Abra o aplicativo em um desktop compatível.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 30 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    permissionState.hidden = true;
    viewfinder.hidden = false;
    $('mission-footer').hidden = false;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      setStatus('A captura de tela foi encerrada pelo sistema. Você pode autorizar novamente.');
      stopCapture();
    });
    setStatus('Modo manual ativo. Navegue no Blogger e capture uma área por vez.');
  } catch (error) {
    setStatus(error?.name === 'NotAllowedError'
      ? 'Permissão de captura cancelada. Nenhuma imagem foi registrada.'
      : 'Não foi possível iniciar a captura de tela: ' + (error?.message || 'erro desconhecido'));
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

async function takeCapture() {
  if (!stream || !video.videoWidth || !video.videoHeight) {
    setStatus('Aguarde a imagem da tela aparecer antes de capturar.');
    return;
  }
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.92));
  if (!blob) {
    setStatus('A imagem não pôde ser criada. Tente novamente.');
    return;
  }
  const captureId = crypto.randomUUID();
  const metadata = {
    contentType: blob.type || 'image/webp',
    width: canvas.width,
    height: canvas.height,
    createdAt: new Date().toISOString()
  };
  try {
    await persistImage(captureId, blob, metadata);
    session = addLayoutMissionCapture(session, currentMission().id, { captureId, ...metadata });
    captures.push({ captureId, blob, metadata });
    persistSession();
    updateMissionUI();
    setStatus('Captura salva localmente. Você pode navegar e fazer outras capturas desta mesma área.');
  } catch (error) {
    setStatus('Falha ao salvar a captura localmente. A imagem não foi contabilizada.');
    console.error(error);
  }
}

function changeZoom(delta) {
  zoom = Math.min(2.5, Math.max(0.5, Number((zoom + delta).toFixed(2))));
  video.style.transform = 'scale(' + zoom + ')';
  $('zoom-level').textContent = Math.round(zoom * 100) + '%';
}

async function openBlogger() {
  try {
    await openUrl('https://www.blogger.com/');
    setStatus('Blogger aberto no navegador padrão. Volte para esta câmera para continuar as capturas.');
  } catch (error) {
    setStatus('Não foi possível abrir o Blogger: ' + (error?.message || 'erro desconhecido'));
  }
}

function confirmArea() {
  try {
    session = confirmLayoutMissionCaptures(session, currentMission().id);
    persistSession();
    setStatus('Capturas confirmadas. A validação visual ainda não está conectada; esta missão permanece aberta e nenhuma próxima etapa será liberada.');
  } catch (error) {
    setStatus(error.message);
  }
}

async function closeApp() {
  const hasImages = session.missions.some(mission => mission.captures.length > 0);
  if (hasImages && !persistSession()) return;
  const message = hasImages
    ? 'As capturas e o progresso foram salvos neste dispositivo. Deseja fechar o aplicativo?'
    : 'Deseja fechar o aplicativo de câmera?';
  if (!window.confirm(message)) return;
  stopCapture();
  try {
    await getCurrentWindow().close();
  } catch {
    window.close();
  }
}

$('next-intro').addEventListener('click', () => {
  introScreen.hidden = true;
  cameraScreen.hidden = false;
});
$('open-camera').addEventListener('click', startCapture);
$('shutter').addEventListener('click', takeCapture);
$('zoom-in').addEventListener('click', () => changeZoom(0.1));
$('zoom-out').addEventListener('click', () => changeZoom(-0.1));
$('confirm-area').addEventListener('click', confirmArea);
$('open-blogger').addEventListener('click', openBlogger);
$('close-app').addEventListener('click', closeApp);

updateMissionUI();
