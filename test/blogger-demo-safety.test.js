import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/demo.html', import.meta.url), 'utf8');
const scriptStart = html.indexOf('<script>');
const scriptEnd = html.indexOf('</script>', scriptStart);
const script = html.slice(scriptStart + '<script>'.length, scriptEnd);

test('tablet demo has unique real HTML ids and every internal link resolves', () => {
  const ids = [...html.matchAll(/\\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size, 'HTML id attributes must be unique');
  const idSet = new Set(ids);
  const hashes = [...html.matchAll(/href="#([^"]+)"/g)].map(match => match[1]);
  for (const target of hashes) {
    assert.ok(idSet.has(target), 'Missing in-page target: #' + target);
  }
});

test('all demo navigation controls point to an existing panel', () => {
  const ids = new Set([...html.matchAll(/\\sid="([^"]+)"/g)].map(match => match[1]));
  const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)].map(match => match[1]);
  assert.ok(controls.length >= 8, 'Expected the primary and settings navigation controls');
  for (const target of controls) {
    assert.ok(ids.has(target), 'aria-controls target does not exist: ' + target);
  }
  for (const id of ['painel','artigos','paginas','tema','configuracoes','dominio','adsense','seo']) {
    assert.match(html, new RegExp('<section[^>]*id="' + id + '"'));
  }
});

test('demo is self-contained and does not load third-party resources', () => {
  assert.doesNotMatch(html, /<(?:script|link|iframe)[^>]+(?:src|href)="https?:\\/\\//i);
  assert.doesNotMatch(html, /url\\(\\s*['"]?https?:\\/\\//i);
});

test('demo never sends requests or accesses browser storage', () => {
  assert.doesNotMatch(script, /\\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\\s*\\(/);
  assert.doesNotMatch(script, /\\b(?:localStorage|sessionStorage|indexedDB)\\b/);
});

test('demo is explicitly marked as fictional and excluded from indexing', () => {
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.match(html, /Prévia visual — dados de exemplo/);
  assert.match(html, /Nenhuma conta ou blog está conectado/);
  assert.match(html, /não acessa o Blogger, não usa credenciais e não executa alterações/);
});

test('demo navigation panels can receive focus after route changes', () => {
  assert.match(html, /function nav\\(moveFocus=false\\)/);
  assert.match(html, /if\\(moveFocus\\)document\\.getElementById\\(id\\)\\.focus\\(\\)/);
  assert.match(html, /addEventListener\\('hashchange',\\(\\)=>nav\\(true\\)\\)/);
});

test('demo drawer restores focus and releases scroll lock when closed', () => {
  assert.match(script, /function close\\(restore\\)/);
  assert.match(script, /document\\.body\\.style\\.overflow=previousOverflow/);
  assert.match(script, /if\\(restore\\)\\{const target=returnFocus&&returnFocus\\.isConnected\\?returnFocus:hamb;target\\.focus\\(\\)\\}/);
  assert.match(script, /overlay\\.addEventListener\\('click',\\(\\)=>close\\(true\\)\\)/);
});

test('demo supports Escape, keyboard focus containment, and responsive drawer state', () => {
  assert.match(script, /e\\.key==='Escape'/);
  assert.match(script, /e\\.key==='Tab'/);
  assert.match(script, /addEventListener\\('resize'/);
  assert.match(script, /side\\.inert=innerWidth<=1024/);
});

test('demo content actions only show explanatory messages and never mutate a blog', () => {
  assert.match(script, /querySelectorAll\\('\\[data-msg\\]'\\)/);
  assert.match(script, /msg\\.textContent=b\\.dataset\\.msg/);
  assert.doesNotMatch(script, /\\b(?:POST|PUT|PATCH|DELETE)\\b/);
});
