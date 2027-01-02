'use strict';
const BRIDGE = 'http://127.0.0.1:43127';

async function pairWithCompanion() {
  const nonceBytes = crypto.getRandomValues(new Uint8Array(32));
  const nonceBinary = Array.from(nonceBytes, byte => String.fromCharCode(byte)).join('');
  const nonce = btoa(nonceBinary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const url = new URL('blogger-layout-camera://pair');
  url.searchParams.set('extensionId', chrome.runtime.id);
  url.searchParams.set('nonce', nonce);
  // Persist the one-time nonce before launching the external Companion URI.
  await chrome.storage.session.set({ pairingNonce: nonce, paired: false, localToken: '' });
  await chrome.tabs.create({ url: url.toString() });
  return { ok: true, message: 'Confirme o ID desta extensão na janela do Companion.' };
}

async function exchangePairing() {
  const state = await chrome.storage.session.get(['pairingNonce', 'paired', 'localToken']);
  if (state.paired && state.localToken) return state.localToken;
  if (!state.pairingNonce) throw new Error('Inicie o pareamento pelo botão Conectar.');
  const response = await fetch(`${BRIDGE}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonce: state.pairingNonce }),
    cache: 'no-store'
  });
  if (response.status === 202) throw new Error('Aguardando sua aprovação no Companion.');
  if (!response.ok) throw new Error('Pareamento recusado ou expirado. Reconecte.');
  const data = await response.json();
  if (typeof data.token !== 'string' || data.token.length < 20) throw new Error('Token local inválido.');
  await chrome.storage.session.set({ paired: true, localToken: data.token, pairingNonce: '' });
  return data.token;
}

async function sendInventory(tabId) {
  const token = await exchangePairing();
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !tab.url.startsWith('https://www.blogger.com/blog/layout')) {
    throw new Error('Abra uma página Layout do Blogger antes de enviar.');
  }
  const result = await chrome.tabs.sendMessage(tabId, { type: 'COLLECT_LAYOUT_INVENTORY' });
  if (!result?.ok || !result.observation) throw new Error(result?.error || 'Não foi possível ler o Layout.');
  const body = JSON.stringify(result.observation);
  if (new TextEncoder().encode(body).length > 96 * 1024) throw new Error('Diagnóstico maior que 96 KiB.');
  const response = await fetch(`${BRIDGE}/observation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body,
    cache: 'no-store'
  });
  if (!response.ok) throw new Error(`Companion recusou o diagnóstico (HTTP ${response.status}).`);
  return await response.json();
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (message?.type === 'PAIR_WITH_COMPANION') return await pairWithCompanion();
    if (message?.type === 'SEND_LAYOUT_INVENTORY') {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id) throw new Error('Nenhuma aba ativa encontrada.');
      return await sendInventory(tab.id);
    }
    if (message?.type === 'DISCONNECT_COMPANION') {
      const state = await chrome.storage.session.get(['localToken']);
      if (state.localToken) {
        const response = await fetch(`${BRIDGE}/disconnect`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${state.localToken}`, 'Content-Type': 'application/json' },
          body: '{}',
          cache: 'no-store'
        });
        if (!response.ok) throw new Error('O Companion não confirmou a revogação local.');
      }
      await chrome.storage.session.clear();
      return { ok: true };
    }
    throw new Error('Ação desconhecida.');
  })().then(value => sendResponse({ ok: true, value }))
    .catch(error => sendResponse({ ok: false, error: error.message || 'Falha na ponte.' }));
  return true;
});