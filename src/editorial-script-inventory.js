import crypto from 'node:crypto';

const MAX_DOCUMENTS = 10000;
const MAX_HTML_PER_DOCUMENT = 2_000_000;
const MAX_THEME_XML = 5_000_000;

function safeHost(raw, base = 'https://www.blogger.com') {
  try {
    const url = new URL(raw, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function getAttribute(attributes, name) {
  const match = String(attributes).match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function scanMarkup(markup, baseUrl) {
  const html = String(markup || '').slice(0, MAX_HTML_PER_DOCUMENT);
  const scripts = [];
  const gifs = [];
  let iframeCount = 0;
  let inlineEventAttributeCount = 0;
  let javascriptUrlCount = 0;
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match;
  while ((match = scriptPattern.exec(html)) !== null) {
    const src = getAttribute(match[1], 'src');
    const type = getAttribute(match[1], 'type').toLowerCase();
    if (src) {
      const host = safeHost(src, baseUrl);
      scripts.push({ kind: 'external', host, type: type || 'classic' });
    } else if (match[2].trim()) {
      scripts.push({
        kind: 'inline',
        type: type || 'classic',
        fingerprint: crypto.createHash('sha256').update(match[2]).digest('hex').slice(0, 16)
      });
    }
  }
  const imagePattern = /<(?:img|source)\b([^>]*)>/gi;
  while ((match = imagePattern.exec(html)) !== null) {
    const src = getAttribute(match[1], 'src') || getAttribute(match[1], 'srcset').split(/[ ,]/)[0];
    if (/\.gif(?:$|[?#])/i.test(src)) gifs.push(safeHost(src, baseUrl) || 'local');
  }
  iframeCount = (html.match(/<iframe\b/gi) || []).length;
  inlineEventAttributeCount = (html.match(/\son[a-z]+\s*=/gi) || []).length;
  javascriptUrlCount = (html.match(/(?:href|src)\s*=\s*["']?\s*javascript:/gi) || []).length;
  const openScriptCount = (html.match(/<script\\b/gi) || []).length;
  const scriptMarkupComplete = openScriptCount === scripts.length;
  return { scripts, gifs, iframeCount, inlineEventAttributeCount, javascriptUrlCount, scriptMarkupComplete };
}

export function buildExistingResourceInventory({
  documents = [],
  themeXml = null,
  themeAvailable = false,
  catalogComplete = false
} = {}) {
  if (!Array.isArray(documents) || documents.length > MAX_DOCUMENTS) {
    throw new Error('invalid_document_inventory');
  }
  const themeInput = typeof themeXml === 'string' ? themeXml : '';
  const themeWithinLimit = themeInput.length <= MAX_THEME_XML;
  const theme = themeWithinLimit ? themeInput : '';
  const themeIsComplete = themeAvailable === true && themeWithinLimit && theme.length > 0;
  const documentHtmlComplete = documents.every(item =>
    item && typeof item.content_html === 'string' && item.content_html.length <= MAX_HTML_PER_DOCUMENT
  );
  const scans = documents.map(item => scanMarkup(item.content_html, item.url));
  if (themeIsComplete) scans.push(scanMarkup(theme, 'https://www.blogger.com'));
  const allScripts = scans.flatMap(item => item.scripts);
  const externalHosts = [...new Set(allScripts.filter(item => item.kind === 'external' && item.host).map(item => item.host))].sort();
  const inlineFingerprints = [...new Set(allScripts.filter(item => item.kind === 'inline').map(item => item.fingerprint))];
  const gifs = scans.reduce((sum, item) => sum + item.gifs.length, 0);
  const scriptCount = allScripts.length;
  const scriptMarkupComplete = scans.every(item => item.scriptMarkupComplete === true);
  const complete = catalogComplete === true && themeIsComplete && documentHtmlComplete && scriptMarkupComplete;
  return {
    available: complete,
    complete,
    documents_scanned: documents.length,
    theme_scanned: themeIsComplete,
    document_html_complete: documentHtmlComplete,
    script_markup_complete: scriptMarkupComplete,
    script_count: scriptCount,
    inline_script_count: allScripts.filter(item => item.kind === 'inline').length,
    external_script_count: allScripts.filter(item => item.kind === 'external').length,
    external_script_hosts: externalHosts.slice(0, 50),
    unique_inline_script_fingerprints: inlineFingerprints.length,
    animated_gif_references: gifs,
    iframe_count: scans.reduce((sum, item) => sum + item.iframeCount, 0),
    inline_event_attribute_count: scans.reduce((sum, item) => sum + item.inlineEventAttributeCount, 0),
    javascript_url_count: scans.reduce((sum, item) => sum + item.javascriptUrlCount, 0),
    note: 'Inventory metadata only. Script bodies are not executed or returned. External resources are not fetched.'
  };
}
