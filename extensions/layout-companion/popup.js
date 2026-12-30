import { isAllowedLayoutUrl } from './core.js';

const inspectButton = document.getElementById('inspect');
const downloadButton = document.getElementById('download');
const status = document.getElementById('status');
const output = document.getElementById('output');
let snapshot = null;

function collectLayoutDomInventory() {
  if (location.origin !== 'https://www.blogger.com' ||
      !(location.pathname === '/blog/layout' || location.pathname.startsWith('/blog/layout/'))) {
    throw new Error('A aba deixou de estar no Layout oficial do Blogger. Inspeção cancelada.');
  }
  const limit = 300;
  const safeAttribute = value => String(value || '')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[email-redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const selector = 'button,[role="button"],[aria-expanded],iframe,main,[role="main"],[role="region"],section,h1,h2,h3,h4';
  const structuralClasses = new Set(['widget','widget-content','widget-title','widget-header','widget-control','section','section-header','section-body','layout','layout-widget','draggable','gadget','container','region','main','header','footer','content','sidebar','column','row','blog']);
  const matched = [...document.querySelectorAll(selector)];
  const isSensitiveAccountControl = element => {
    if (element.closest('header,nav,[role="banner"],[role="navigation"]')) return true;
    const label = [element.getAttribute('aria-label'), element.getAttribute('title'),
      element.innerText || element.textContent || ''].join(' ').toLowerCase();
    return /\b(account|conta|profile|perfil|sign out|sair)\b/.test(label) ||
      /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(label);
  };
  const elements = matched.filter(element => !isSensitiveAccountControl(element)).slice(0, limit);
  const nodes = elements.map((element, index) => {
    const interactive = element.matches('button,[role="button"],[aria-expanded]');
    const heading = /^H[1-4]$/.test(element.tagName);
    const text = interactive || heading
      ? safeAttribute(element.innerText || element.textContent || '').slice(0, 160)
      : '';
    return {
      index,
      tag: element.tagName.toLowerCase(),
      // Element IDs and arbitrary class names can contain tenant-specific identifiers.
      // Keep only generic structural classes from a small allowlist.
      classes: [...element.classList].filter(name => structuralClasses.has(name.toLowerCase())).slice(0, 8),
      role: safeAttribute(element.getAttribute('role')),
      ariaLabel: safeAttribute(element.getAttribute('aria-label')),
      title: safeAttribute(element.getAttribute('title')),
      expanded: element.getAttribute('aria-expanded'),
      text,
      iframeTitle: element.tagName === 'IFRAME' ? safeAttribute(element.getAttribute('title')) : ''
    };
  });
  const snapshot = {
    format: 'blogger-layout-dom-inventory',
    version: 1,
    inspectedAt: new Date().toISOString(),
    page: {
      origin: location.origin,
      path: location.pathname.replace(/(\\/blog\\/layout\\/)[^/]+/, '$1[blog-id-redacted]'),
      title: 'Blogger Layout'
    },
    counts: {
      totalMatched: matched.length,
      included: nodes.length,
      truncated: matched.length > limit
    },
    nodes
  };
  // Keep the exported file within the server's 96 KiB contract. Remove only
  // trailing observations; never mutate the Blogger page.
  const encoder = new TextEncoder();
  while (encoder.encode(JSON.stringify(snapshot)).byteLength > 96 * 1024 && snapshot.nodes.length) {
    snapshot.nodes.pop();
    snapshot.counts.included = snapshot.nodes.length;
    snapshot.counts.truncated = true;
  }
  if (encoder.encode(JSON.stringify(snapshot)).byteLength > 96 * 1024) {
    throw new Error('O diagnóstico ultrapassou o tamanho seguro mesmo após a redução local.');
  }
  return snapshot;
}

inspectButton.addEventListener('click', async () => {
  snapshot = null;
  downloadButton.disabled = true;
  output.hidden = true;
  inspectButton.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !isAllowedLayoutUrl(tab.url)) {
      throw new Error('Abra https://www.blogger.com/blog/layout/ nesta aba. A extensão não examina outras páginas.');
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: collectLayoutDomInventory
    });
    snapshot = results?.[0]?.result || null;
    if (!snapshot || snapshot.format !== 'blogger-layout-dom-inventory') {
      throw new Error('O navegador não retornou um diagnóstico válido.');
    }
    output.textContent = JSON.stringify(snapshot, null, 2);
    output.hidden = false;
    downloadButton.disabled = false;
    status.textContent = snapshot.counts.included + ' elementos estruturais/controles registrados localmente. Nenhuma ação foi executada no Blogger.';
  } catch (error) {
    status.textContent = error.message || 'Não foi possível examinar esta aba.';
  } finally {
    inspectButton.disabled = false;
  }
});

downloadButton.addEventListener('click', () => {
  if (!snapshot) return;
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'blogger-layout-dom.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
