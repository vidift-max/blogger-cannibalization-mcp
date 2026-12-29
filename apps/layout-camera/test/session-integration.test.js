import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createLayoutCameraSession,
  addLayoutMissionCapture,
  confirmLayoutMissionCaptures,
  applyLayoutMissionValidation,
  reopenLayoutMissionAfterValidationError,
  getLayoutCameraSessionProgress,
  isValidLayoutCameraSession,
  recoverOrphanedLayoutCaptures
} from '../../../src/layout-camera-session.js';

test('companion session accepts complementary captures and never advances on confirmation alone', () => {
  const missions = [
    { id: 'overview', title: 'Layout inteiro', instruction: 'Capture o Layout inteiro.' },
    { id: 'header', title: 'Cabeçalho', instruction: 'Capture o cabeçalho.' }
  ];
  let session = createLayoutCameraSession(missions, { sessionId: 'companion-test' });
  for (let index = 0; index < 120; index += 1) {
    session = addLayoutMissionCapture(session, 'overview', {
      captureId: 'overview-' + index,
      contentType: 'image/webp',
      width: 1600,
      height: 900
    });
  }
  session = confirmLayoutMissionCaptures(session, 'overview');
  const progress = getLayoutCameraSessionProgress(session);
  assert.equal(progress.currentCaptureCount, 120);
  assert.equal(progress.awaitingValidation, true);
  assert.equal(session.currentMissionIndex, 0);
  assert.equal(session.missions[0].status, 'validating');
});


test('companion accepts only platform-supplied mission handoffs instead of inventing a fixed three-mission plan', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(app, /blogger-layout-camera:/);
  assert.match(app, /invoke\('fetch_companion_missions'/);
  assert.match(app, /missionResult\.missions\.map/);
  assert.doesNotMatch(app, /payload\.missions\.length > 30/);
  assert.match(app, /architectureFingerprint/);
  assert.match(app, /serverCaptureRunId/);
  assert.match(app, /captureRunId: handoff\.serverCaptureRunId/);
  assert.match(app, /canvas\.toBlob\(resolve, 'image\/webp', 0\.68\)/);
  assert.match(app, /waiting-for-platform/);
  assert.doesNotMatch(app, /id: 'overview'.*id: 'header'.*id: 'gadgets'/s);
});

test('Tauri companion registers the platform handoff protocol for desktop and Android', async () => {
  const config = JSON.parse(await readFile(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const cargo = await readFile(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');
  const rust = await readFile(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.deepEqual(config.plugins['deep-link'].desktop.schemes, ['blogger-layout-camera']);
  assert.deepEqual(config.plugins['deep-link'].mobile[0].scheme, ['blogger-layout-camera']);
  assert.match(cargo, /tauri-plugin-deep-link/);
  assert.match(cargo, /tauri-plugin-single-instance/);
  assert.match(rust, /tauri_plugin_deep_link::init/);
  assert.match(rust, /fetch_companion_missions/);
  assert.match(rust, /guided-captures\/companion-missions/);
});


test('confirmed companion captures upload through native HTTPS using a scoped token without storing the token locally', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const rust = await readFile(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.match(app, /uploadMissionCaptures\(mission\)/);
  assert.match(app, /invoke\('upload_companion_capture'/);
  assert.match(app, /uploadToken = token/);
  assert.match(app, /invoke\('exchange_companion_handoff_code'/);
  assert.match(app, /let handoffReady = false/);
  assert.match(app, /localStorage\.setItem\(HANDOFF_KEY, JSON\.stringify\(handoff\)\)/);
  assert.match(rust, /\.bearer_auth\(token\)/);
  assert.match(rust, /CAPTURE_UPLOAD_URL/);
  assert.match(rust, /image\.len\(\) > 5 \* 1024 \* 1024/);
  assert.match(rust, /guided-captures/);
});

test('only a successful visual validation advances the companion to the next mission', () => {
  const missions = [
    { id: 'overview', title: 'Layout inteiro', instruction: 'Capture o Layout inteiro.' },
    { id: 'header', title: 'Cabeçalho', instruction: 'Capture o cabeçalho.' }
  ];
  let session = createLayoutCameraSession(missions, { sessionId: 'validation-test' });
  session = addLayoutMissionCapture(session, 'overview', {
    captureId: 'overview-validated',
    contentType: 'image/webp',
    width: 1600,
    height: 900
  });
  session = confirmLayoutMissionCaptures(session, 'overview');
  assert.equal(session.currentMissionIndex, 0);
  session = applyLayoutMissionValidation(session, 'overview', {
    passed: true,
    coverageComplete: true,
    readable: true,
    feedback: 'Cobertura completa.'
  });
  assert.equal(session.currentMissionIndex, 1);
  assert.equal(session.missions[0].status, 'approved');
  assert.equal(session.status, 'active');
});

test('provider failures reopen the current mission without fabricating an AI rejection', () => {
  const missions = [{ id: 'overview', title: 'Layout inteiro', instruction: 'Capture o Layout inteiro.' }];
  let session = createLayoutCameraSession(missions, { sessionId: 'retry-test' });
  session = addLayoutMissionCapture(session, 'overview', {
    captureId: 'overview-retry',
    contentType: 'image/webp',
    width: 1600,
    height: 900
  });
  session = confirmLayoutMissionCaptures(session, 'overview');
  session = reopenLayoutMissionAfterValidationError(session, 'overview');
  assert.equal(session.currentMissionIndex, 0);
  assert.equal(session.missions[0].status, 'capturing');
  assert.equal(session.missions[0].userConfirmed, false);
  assert.equal(session.missions[0].captures.length, 1);
});

test('the companion never calls paid visual validation while the free local provider is unavailable', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const rust = await readFile(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /invoke\('validate_companion_mission'/);
  assert.match(app, /validação visual local e gratuita ainda não está integrada/);
  assert.match(app, /nenhuma API paga será chamada/);
  assert.match(app, /uploadMissionCaptures\(mission\)/);
  assert.match(rust, /validate_companion_mission/);
  assert.match(rust, /CAPTURE_VALIDATION_URL/);
});


test('pause control stops screen capture while preserving the current mission and local progress', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="pause-camera"/);
  assert.match(html, /id="camera-state-message"/);
  assert.match(app, /function pauseCapture\(\)/);
  assert.match(app, /if \(!persistSession\(\)\) return;/);
  assert.match(app, /capturePaused = true;/);
  assert.match(app, /stopCapture\(\);/);
  assert.match(app, /Retomar captura/);
  assert.match(app, /pause-camera'\)\.addEventListener\('click', pauseCapture\)/);
  assert.match(app, /capturePaused = false;/);
});


test('companion runs a free local technical preflight but never treats it as semantic mission approval', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const quality = await readFile(new URL('../src/local-capture-quality.js', import.meta.url), 'utf8');
  assert.match(app, /assessCaptureQuality/);
  assert.match(app, /Pré-análise técnica sem alertas/);
  assert.match(app, /A pré-análise não aprova a missão/);
  assert.match(quality, /does not understand Blogger content or approve mission coverage/);
  assert.doesNotMatch(quality, /coverageComplete|missionApproved/);
});

test('native window close is intercepted and minimizing stops screen sharing while preserving captures', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(app, /onCloseRequested\(async event =>/);
  assert.match(app, /event\.preventDefault\(\)/);
  assert.match(app, /closeApproved = true/);
  assert.match(app, /if \(stream\) pauseCapture\(\)/);
  assert.match(app, /Aplicativo minimizado/);
  assert.match(app, /As capturas e o progresso foram salvos neste dispositivo/);
});

test('restored sessions are validated and malformed state is never accepted as progress', () => {
  const valid = createLayoutCameraSession([
    { id: 'layout', title: 'Layout', instruction: 'Capture o Layout.' },
    { id: 'gadgets', title: 'Gadgets', instruction: 'Capture os Gadgets.' }
  ], { sessionId: 'restore-safe' });
  assert.equal(isValidLayoutCameraSession(valid), true);
  const badIndex = structuredClone(valid);
  badIndex.currentMissionIndex = 99;
  assert.equal(isValidLayoutCameraSession(badIndex), false);
  const duplicateCapture = structuredClone(valid);
  duplicateCapture.missions[0].captures = [{ captureId: 'same' }];
  duplicateCapture.missions[1].captures = [{ captureId: 'same' }];
  assert.equal(isValidLayoutCameraSession(duplicateCapture), false);
  const falseApproval = structuredClone(valid);
  falseApproval.missions[0].status = 'approved';
  falseApproval.missions[0].userConfirmed = true;
  falseApproval.currentMissionIndex = 1;
  assert.equal(isValidLayoutCameraSession(falseApproval), false);
});

test('orphaned images are recovered only for the same session and current mission', () => {
  const session = createLayoutCameraSession([
    { id: 'layout', title: 'Layout', instruction: 'Capture o Layout.' },
    { id: 'gadgets', title: 'Gadgets', instruction: 'Capture os Gadgets.' }
  ], { sessionId: 'recover-session' });
  const result = recoverOrphanedLayoutCaptures(session, [
    { captureId: 'lost-1', metadata: { sessionId: 'recover-session', missionId: 'layout', width: 1600, height: 900 } },
    { captureId: 'wrong-session', metadata: { sessionId: 'another-session', missionId: 'layout' } },
    { captureId: 'wrong-mission', metadata: { sessionId: 'recover-session', missionId: 'gadgets' } }
  ]);
  assert.deepEqual(result.recovered, ['lost-1']);
  assert.equal(result.session.missions[0].captures.length, 1);
  assert.equal(result.session.missions[0].captures[0].captureId, 'lost-1');
  assert.equal(session.missions[0].captures.length, 0);
});

test('a valid platform handoff opens the guided camera screen automatically but keeps OS capture permission user-initiated', async () => {
  const app = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const handoff = app.slice(app.indexOf('async function applyHandoffUrl'), app.indexOf('let controlPollInFlight'));
  assert.match(handoff, /introScreen\.hidden = true/);
  assert.match(handoff, /cameraScreen\.hidden = false/);
  assert.match(handoff, /Agente ativado/);
  assert.match(handoff, /toque em “Abrir câmera”/);
  assert.doesNotMatch(handoff, /startCapture\(\)/);
});
