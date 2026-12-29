const MAX_NODES = 300;
const MAX_TEXT = 160;
const MAX_CLASSES = 8;
const MAX_CLASS_LENGTH = 64;
const EMAIL = /[\\w.+-]+@[\\w.-]+\\.[a-z]{2,}/gi;
const CONTROL_CHARS = /[\\u0000-\\u001f\\u007f]/g;

function safeLabel(value, limit = MAX_TEXT) {
  const raw = String(value ?? '');
  if (/(?:\\baccount\\b|\\bconta\\b|\\bprofile\\b|\\bperfil\\b|sign out|sair)/i.test(raw) || EMAIL.test(raw)) {
    EMAIL.lastIndex = 0;
    return '';
  }
  EMAIL.lastIndex = 0;
  return raw
    .replace(EMAIL, '[redacted]')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function safeClass(value) {
  const token = safeLabel(value, MAX_CLASS_LENGTH);
  if (!token || /(?:account|profile|email|user|avatar|session|token|csrf|auth)/i.test(token)) return null;
  return /^[a-zA-Z0-9_-]+$/.test(token) ? token : null;
}

export function sanitizeLayoutObservation(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Observação do Layout inválida.');
  }
  if (input.format !== 'blogger-layout-dom-inventory' || input.version !== 1) {
    throw new TypeError('Formato de observação não reconhecido.');
  }
  if (input.page?.origin !== 'https://www.blogger.com') {
    throw new TypeError('A origem da observação não é permitida.');
  }
  if (input.page?.path !== '/blog/layout/[blog-id-redacted]' &&
      input.page?.path !== '/blog/layout') {
    throw new TypeError('O caminho precisa estar redigido e limitado ao Layout.');
  }
  if (!Array.isArray(input.nodes) || input.nodes.length > MAX_NODES) {
    throw new TypeError('A observação excede o limite de elementos.');
  }
  if (!input.counts || !Number.isInteger(input.counts.totalMatched) ||
      !Number.isInteger(input.counts.included) ||
      input.counts.totalMatched < input.nodes.length ||
      input.counts.included !== input.nodes.length ||
      input.counts.totalMatched > 100000) {
    throw new TypeError('Contadores da observação inválidos.');
  }

  const seen = new Set();
  const nodes = input.nodes.map(node => {
    if (!node || typeof node !== 'object' || Array.isArray(node) ||
        !Number.isInteger(node.index) || node.index < 0 || seen.has(node.index)) {
      throw new TypeError('Índice de elemento inválido ou duplicado.');
    }
    seen.add(node.index);
    const tag = String(node.tag || '').toLowerCase();
    if (!/^(main|section|div|button|h1|h2|h3|h4|iframe)$/.test(tag)) {
      throw new TypeError('Tipo de elemento não permitido na observação.');
    }
    const classes = Array.isArray(node.classes)
      ? node.classes.slice(0, MAX_CLASSES).map(safeClass).filter(Boolean)
      : [];
    const role = safeLabel(node.role, 40);
    const label = safeLabel(node.ariaLabel, MAX_TEXT);
    const title = safeLabel(node.title, MAX_TEXT);
    const text = /^(button|h1|h2|h3|h4)$/.test(tag) ? safeLabel(node.text, MAX_TEXT) : '';
    const iframeTitle = tag === 'iframe' ? safeLabel(node.iframeTitle, MAX_TEXT) : '';
    const expanded = node.expanded === 'true' || node.expanded === 'false'
      ? node.expanded : null;
    return {
      index: node.index,
      tag,
      classes,
      role,
      ariaLabel: label,
      title,
      expanded,
      text,
      iframeTitle
    };
  });

  const observation = {
    format: 'blogger-layout-dom-observation',
    version: 1,
    inspectedAt: safeLabel(input.inspectedAt, 40),
    page: { origin: 'https://www.blogger.com', path: '/blog/layout/[blog-id-redacted]' },
    counts: {
      totalMatched: input.counts.totalMatched,
      included: nodes.length,
      truncated: input.counts.truncated === true
    },
    nodes
  };
  if (Buffer.byteLength(JSON.stringify(observation), 'utf8') > 96 * 1024) {
    throw new TypeError('A observação excede o tamanho permitido.');
  }
  return observation;
}

export const layoutObservationLimits = Object.freeze({
  maxNodes: MAX_NODES,
  maxPayloadBytes: 96 * 1024,
  maxLabelLength: MAX_TEXT
});
