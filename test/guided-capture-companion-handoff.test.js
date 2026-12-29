import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('platform deep link carries a one-time handoff code, never a bearer upload token', async () => {
  const theme = await read('../public/theme-guided-capture.js');
  assert.match(theme, /companion-code/);
  assert.match(theme, /handoffCode: codeResult\.handoffCode/);
  assert.match(theme, /version: 2/);
  assert.doesNotMatch(theme, /uploadToken: tokenResult\.token/);
  assert.doesNotMatch(theme, /companion-token/);
});

test('handoff code is stored only as a hash and expires after two minutes', async () => {
  const migration = await read('../db/migrations/043_layout_camera_companion_upload_tokens.sql');
  const routes = await read('../src/editorial-media-routes.js');
  assert.match(migration, /handoff_code_hash CHAR\(64\) PRIMARY KEY/);
  assert.match(migration, /token_hash CHAR\(64\) UNIQUE/);
  assert.match(migration, /handoff_expires_at TIMESTAMPTZ NOT NULL/);
  assert.match(migration, /exchanged_at TIMESTAMPTZ/);
  assert.match(migration, /handoff_expires_at <= expires_at/);
  assert.match(migration, /exchanged_at IS NULL AND token_hash IS NULL/);
  assert.match(routes, /hashSession\(handoffCode\)/);
  assert.match(routes, /interval '2 minutes'/);
  assert.match(routes, /grant_row\.exchanged_at IS NULL/);
  assert.match(routes, /grant_row\.handoff_expires_at>now\(\)/);
  assert.match(routes, /SET token_hash=\$1, exchanged_at=now\(\)/);
});

test('native companion redeems the code over HTTPS and checks blog/run binding before using token', async () => {
  const native = await read('../apps/layout-camera/src-tauri/src/main.rs');
  const app = await read('../apps/layout-camera/src/main.js');
  assert.match(native, /exchange_companion_handoff_code/);
  assert.match(native, /COMPANION_HANDOFF_EXCHANGE_URL/);
  assert.match(native, /redirect\(reqwest::redirect::Policy::none\(\)\)/);
  assert.match(native, /parsed\.get\("blogId"\)/);
  assert.match(native, /parsed\.get\("captureRunId"\)/);
  assert.match(native, /parsed\.get\("architectureFingerprint"\)/);
  assert.match(app, /payload\?\.version !== 2/);
  assert.match(app, /invoke\('exchange_companion_handoff_code'/);
  assert.match(app, /let handoffReady = false/);
  assert.doesNotMatch(app, /String\(payload\.uploadToken\)/);
});

test('the bearer token remains in app memory and is not persisted with handoff metadata', async () => {
  const app = await read('../apps/layout-camera/src/main.js');
  const handoffBlock = app.slice(app.indexOf('const nextHandoff ='), app.indexOf('if (session.sessionId', app.indexOf('const nextHandoff =')));
  assert.doesNotMatch(handoffBlock, /token|authorization/i);
  assert.match(app, /uploadToken = token/);
  assert.match(app, /localStorage\.setItem\(HANDOFF_KEY, JSON\.stringify\(handoff\)\)/);
});

test('exchange atomically consumes one code, binds it to the active run and returns a scoped token only once', async () => {
  const routes = await read('../src/editorial-media-routes.js');
  const exchange = routes.slice(
    routes.indexOf("post('/guided-captures/companion-exchange'"),
    routes.indexOf("get('/guided-captures/companion-missions'")
  );
  assert.match(exchange, /randomBytes\(32\)\.toString\('base64url'\)/);
  assert.match(exchange, /UPDATE guided_layout_capture_companion_tokens grant_row/);
  assert.match(exchange, /grant_row\.handoff_code_hash=\$2/);
  assert.match(exchange, /grant_row\.exchanged_at IS NULL/);
  assert.match(exchange, /grant_row\.revoked_at IS NULL/);
  assert.match(exchange, /grant_row\.token_hash IS NULL/);
  assert.match(exchange, /capture_run\.user_id=grant_row\.user_id/);
  assert.match(exchange, /capture_run\.blog_id=grant_row\.blog_id/);
  assert.match(exchange, /capture_run\.architecture_fingerprint=grant_row\.architecture_fingerprint/);
  assert.match(exchange, /capture_run\.status='active'/);
  assert.match(exchange, /guided_capture_handoff_code_invalid_expired_or_used/);
  assert.match(exchange, /return res\.json\(\{[\s\S]*token,/);
  assert.match(exchange, /Cache-Control', 'no-store, private'/);
});

test('bearer token is not written to browser storage or restored after app restart', async () => {
  const app = await read('../apps/layout-camera/src/main.js');
  assert.match(app, /let handoffReady = false/);
  assert.match(app, /uploadToken = ''/);
  assert.match(app, /uploadToken = token/);
  assert.doesNotMatch(app, /localStorage\.setItem\([^\n]*(?:token|authorization)/i);
  assert.doesNotMatch(app, /localStorage\.getItem\([^\n]*(?:token|authorization)/i);
  assert.match(app, /Restored metadata never restores the bearer token/);
});

test('a new or invalid deep-link attempt clears any previous in-memory bearer grant before redemption', async () => {
  const app = await read('../apps/layout-camera/src/main.js');
  const start = app.indexOf('async function applyHandoffUrl');
  const exchange = app.indexOf("invoke('exchange_companion_handoff_code'", start);
  const clearReady = app.indexOf('handoffReady = false;', start);
  const clearToken = app.indexOf("uploadToken = '';", start);
  assert.ok(start >= 0 && exchange > start);
  assert.ok(clearReady > start && clearReady < exchange);
  assert.ok(clearToken > start && clearToken < exchange);
});



test('remote companion controls are scoped to owner, blog and active run with terminal stop', async () => {
  const migration = await read('../db/migrations/046_layout_camera_companion_controls.sql');
  const routes = await read('../src/editorial-media-routes.js');
  const native = await read('../apps/layout-camera/src-tauri/src/main.rs');
  const app = await read('../apps/layout-camera/src/main.js');
  const platform = await read('../public/theme-guided-capture.js');
  assert.match(platform, /Pausar agente/);
  assert.match(platform, /Retomar agente/);
  assert.match(platform, /Parar agente/);
  assert.match(platform, /guided-captures\/companion-control/);
  assert.match(migration, /state IN \('running', 'paused', 'stopped'\)/);
  assert.match(migration, /UNIQUE \(user_id, blog_id, capture_run_id\)/);
  assert.match(routes, /post\('\/guided-captures\/companion-control', currentUser, requireCsrf/);
  assert.match(routes, /selectedCaptureBlog\(req\.user\.id, blogId\)/);
  assert.match(routes, /WHERE id=\$1 AND user_id=\$2 AND blog_id=\$3 AND status='active'/);
  assert.match(routes, /state <> 'stopped'/);
  assert.match(routes, /control_state === 'paused'/);
  assert.match(routes, /readOnlyBootstrap/);
  assert.match(routes, /control_state === 'stopped'/);
  assert.match(routes, /req\.path !== '\/guided-captures\/companion-control'/);
  assert.match(native, /poll_companion_control/);
  assert.match(native, /guided-captures\/companion-control/);
  assert.match(app, /setInterval\(\(\) => \{ void pollRemoteControl\(\); \}, 2000\)/);
  assert.match(app, /A plataforma enviou PARAR/);
  assert.match(app, /remoteControlState !== 'running'/);
  assert.match(app, /controle remoto da plataforma/);
  assert.match(app, /A plataforma solicitou PAUSAR/);
});
