(() => {
  'use strict';
  const MAX_NODES = 300;
  const MAX_TEXT = 160;
  const SELECTOR = 'main, section, [role="main"], button, h1, h2, h3, h4, iframe';
  const EMAIL = /[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}/gi;
  const CONTROL = /[\\u0000-\\u001f\\u007f]/g;

  function safe(value, limit = MAX_TEXT) {
    const text = String(value || '').replace(EMAIL, '[redacted]')
      .replace(CONTROL, ' ').replace(/\\s+/g, ' ').trim().slice(0, limit);
    if (/(?:\\baccount\\b|\\bconta\\b|\\bprofile\\b|\\bperfil\\b|sign out|sair)/i.test(text)) return '';
    return text;
  }

  function collect() {
    if (location.origin !== 'https://www.blogger.com' ||
        !/^\\/blog\\/layout(?:\\/|$)/.test(location.pathname)) {
      throw new Error('Abra a página Layout oficial do Blogger.');
    }
    const allowedTags = new Set(['main', 'section', 'div', 'button', 'h1', 'h2', 'h3', 'h4', 'iframe']);
    const matched = Array.from(document.querySelectorAll(SELECTOR))
      .filter(element => allowedTags.has(element.tagName.toLowerCase()));
    const nodes = matched.slice(0, MAX_NODES).map((element, index) => {
      const tag = element.tagName.toLowerCase();
      const classes = Array.from(element.classList || []).slice(0, 8)
        .filter(name => /^[a-zA-Z0-9_-]{1,64}$/.test(name) &&
          !/(account|profile|email|user|avatar|session|token|csrf|auth)/i.test(name));
      const headingOrButton = /^(button|h1|h2|h3|h4)$/.test(tag);
      return {
        index, tag, classes,
        role: safe(element.getAttribute('role'), 40),
        ariaLabel: safe(element.getAttribute('aria-label')),
        title: safe(element.getAttribute('title')),
        expanded: ['true', 'false'].includes(element.getAttribute('aria-expanded'))
          ? element.getAttribute('aria-expanded') : null,
        text: headingOrButton ? safe(element.innerText || element.textContent) : '',
        iframeTitle: tag === 'iframe' ? safe(element.getAttribute('title')) : ''
      };
    });
    return {
      format: 'blogger-layout-dom-inventory',
      version: 1,
      inspectedAt: new Date().toISOString(),
      page: { origin: 'https://www.blogger.com', path: '/blog/layout/[blog-id-redacted]' },
      counts: { totalMatched: matched.length, included: nodes.length, truncated: matched.length > MAX_NODES },
      nodes
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'COLLECT_LAYOUT_INVENTORY') return false;
    try { sendResponse({ ok: true, observation: collect() }); }
    catch (error) { sendResponse({ ok: false, error: error.message || 'Falha na leitura.' }); }
    return false;
  });
})();