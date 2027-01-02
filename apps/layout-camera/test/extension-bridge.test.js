import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../extension/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
const contentSource = readFileSync(new URL('content.js', root), 'utf8');
const workerSource = readFileSync(new URL('service-worker.js', root), 'utf8');
const popupSource = readFileSync(new URL('popup.js', root), 'utf8');

function element(tag, props = {}) {
  return {
    tagName: tag.toUpperCase(),
    classList: props.classes || [],
    innerText: props.text || '',
    textContent: props.text || '',
    getAttribute(name) { return props[name] ?? null; }
  };
}
function runCollector(pathname = '/blog/layout/123', elements = [
  element('h2', { text: 'Cabeçalho' }),
  element('button', { text: 'Editar gadget', 'aria-label': 'Editar gadget', 'aria-expanded': 'false', classes: ['gadget-control'] }),
  element('div', { text: 'não deve ser coletado' })
]) {
  let listener;
  const context = {
    location: { origin: 'https://www.blogger.com', pathname },
    document: { querySelectorAll: () => elements },
    chrome: { runtime: { onMessage: { addListener(fn) { listener = fn; } } } },
    Array, String, RegExp, Date, Error
  };
  vm.runInNewContext(contentSource, context);
  let response;
  listener({ type: 'COLLECT_LAYOUT_INVENTORY' }, {}, value => { response = value; });
  return response;
}

test('extension manifest limits injection to Blogger Layout and optional loopback permission', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab']);
  assert.deepEqual(manifest.host_permissions || [], []);
  assert.deepEqual(manifest.optional_host_permissions, ['http://127.0.0.1/*']);
  assert.equal(manifest.content_scripts[0].matches[0], 'https://www.blogger.com/blog/layout*');
});

test('collector emits the exact inventory envelope and does not preserve IDs or arbitrary text', () => {
  const result = runCollector();
  assert.equal(result.ok, true);
  const value = result.observation;
  assert.equal(value.format, 'blogger-layout-dom-inventory');
  assert.equal(value.version, 1);
  assert.equal(value.page.path, '/blog/layout/[blog-id-redacted]');
  assert.equal(value.counts.included, value.nodes.length);
  assert.equal(value.nodes[1].text, 'Editar gadget');
  assert.equal('id' in value.nodes[0], false);
  assert.equal(JSON.stringify(value).includes('não deve ser coletado'), false);
});

test('collector rejects pages outside Blogger Layout', () => {
  const result = runCollector('/blog/posts');
  assert.equal(result.ok, false);
});

test('collector caps node count and strips email addresses', () => {
  const elements = Array.from({ length: 350 }, (_, i) => element('button', { text: i === 0 ? 'Contato a@b.com' : 'Ação' }));
  const result = runCollector('/blog/layout/123', elements);
  assert.equal(result.ok, true);
  assert.equal(result.observation.nodes.length, 300);
  assert.equal(result.observation.counts.truncated, true);
  assert.equal(result.observation.nodes[0].text.includes('@'), false);
});

test('bridge uses explicit approval, session-only token and no Blogger write APIs', () => {
  assert.match(workerSource, /chrome\.storage\.session/);
  assert.match(workerSource, /blogger-layout-camera:\/\/pair/);
  assert.match(workerSource, /\/pair/);
  assert.match(workerSource, /\/observation/);
  assert.match(workerSource, /Authorization/);
  assert.ok(workerSource.includes('${BRIDGE}/disconnect'));
  assert.match(popupSource, /chrome\.permissions\.request/);
  assert.match(popupSource, /DISCONNECT_COMPANION/);
  assert.doesNotMatch(contentSource, /\.click\(|\.submit\(|\.value\s*=|fetch\(/);
  assert.doesNotMatch(workerSource, /https:\/\/www\.blogger\.com.*(?:POST|PUT|PATCH|DELETE)/i);
});

test('pairing generates the 43-character unpadded base64url nonce expected by Companion', async () => {
  let listener;
  let createdUrl = '';
  let storedState = null;
  const eventOrder = []
  const context = {
    crypto: { getRandomValues(bytes) { for (let i = 0; i < bytes.length; i += 1) bytes[i] = 255; return bytes; } },
    Uint8Array,
    Array,
    URL,
    btoa: value => Buffer.from(value, 'binary').toString('base64'),
    chrome: {
      runtime: { id: 'a'.repeat(32), onMessage: { addListener(fn) { listener = fn; } } },
      tabs: { async create({ url }) { eventOrder.push('launch'); createdUrl = url; } },
      storage: { session: { async set(value) { eventOrder.push('persist'); storedState = value; }, async get() { return {}; }, async clear() {} } }
    }
  };
  vm.runInNewContext(workerSource, context);
  const response = await new Promise(resolve => {
    listener({ type: 'PAIR_WITH_COMPANION' }, {}, resolve);
  });
  const nonce = new URL(createdUrl).searchParams.get('nonce');
  assert.equal(response.ok, true);
  assert.equal(nonce.length, 43);
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(storedState.pairingNonce, nonce);
  assert.deepEqual(eventOrder, ['persist', 'launch']);
});

test('native Companion registers and handles the pairing deep link with explicit user approval', async () => {
  const app = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const tauri = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.match(workerSource, /blogger-layout-camera:\/\/pair/);
  assert.match(app, /deepLink\.onOpenUrl/);
  assert.match(app, /parsedUrl\.hostname === 'pair'/);
  assert.match(app, /register_companion_extension_pairing/);
  assert.match(app, /approve_companion_extension_pairing/);
  assert.match(app, /deny_companion_extension_pairing/);
  assert.deepEqual(tauri.plugins['deep-link'].desktop.schemes, ['blogger-layout-camera']);
});
