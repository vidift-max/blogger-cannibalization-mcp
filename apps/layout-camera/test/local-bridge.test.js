import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const js = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');

test('Companion requires explicit extension pairing approval', () => {
  assert.match(html, /id="extension-pairing"/);
  assert.match(html, /id="approve-extension"/);
  assert.match(html, /id="deny-extension"/);
  assert.match(js, /parsedUrl\.hostname === 'pair'/);
  assert.match(js, /introScreen\.hidden = true;\s*cameraScreen\.hidden = false;/);
  assert.match(js, /register_companion_extension_pairing/);
  assert.match(js, /approve_companion_extension_pairing/);
  assert.match(js, /deny_companion_extension_pairing/);
  assert.match(js, /set_companion_bridge_context/);
  assert.match(js, /await invoke\('start_companion_local_bridge'\)/);
  assert.match(js, /await invoke\('clear_companion_bridge_context'\)/);
  assert.match(js, /Desconectar extensão/);
});

test('local bridge is loopback-only, origin-bound and payload-bounded', () => {
  assert.match(rust, /127\.0\.0\.1:43127/);
  assert.match(rust, /chrome-extension:\/\//);
  assert.match(rust, /Access-Control-Allow-Origin/);
  assert.match(rust, /COMPANION_LOCAL_BRIDGE_MAX_BYTES: usize = 96 \* 1024/);
  assert.match(rust, /server_started\.load\(Ordering::Acquire\)/);
  assert.match(rust, /\/pair/);
  assert.match(rust, /\/observation/);
  assert.match(rust, /COMPANION_OBSERVATION_URL/);
  assert.doesNotMatch(rust, /Access-Control-Allow-Origin", "\*"/);
});

test('extension pairing does not expose the platform token to the browser extension', () => {
  assert.match(rust, /fn set_companion_bridge_context/);
  assert.match(rust, /context\.token/);
  assert.match(rust, /bearer_auth\(context\.token\)/);
  assert.match(js, /O token da plataforma continua somente no Companion/);
});

test('local bridge revalidates the live pairing and inspection context before forwarding', () => {
  assert.match(rust, /let context_is_current = inner\.lock\(\)/);
  assert.match(rust, /current\.blog_id == context\.blog_id/);
  assert.match(rust, /current\.capture_run_id == context\.capture_run_id/);
  assert.match(rust, /current\.architecture_fingerprint == context\.architecture_fingerprint/);
  assert.match(rust, /companion_pairing_is_active\(current\)/);
  assert.match(rust, /companion_bridge_session_changed/);
});

test('local bridge rejects unexpected Host headers before CORS handling', () => {
  assert.match(rust, /bridge_host_is_loopback/);
  assert.match(rust, /companion_bridge_host_denied/);
  assert.ok(rust.includes('if path == "/disconnect"'));
});
