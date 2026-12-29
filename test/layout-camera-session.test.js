import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLayoutCameraSession,
  addLayoutMissionCapture,
  confirmLayoutMissionCaptures,
  applyLayoutMissionValidation,
  getLayoutCameraSessionProgress
} from '../src/layout-camera-session.js';

const missions = [
  { id: 'overview', title: 'Visão geral', instruction: 'Capture o Layout inteiro.' },
  { id: 'header', title: 'Cabeçalho', instruction: 'Capture o cabeçalho por inteiro.' }
];

function addCaptures(session, missionId, count) {
  let next = session;
  for (let index = 1; index <= count; index += 1) {
    next = addLayoutMissionCapture(next, missionId, {
      captureId: missionId + '-' + index,
      sha256: 'hash-' + index,
      contentType: 'image/webp',
      width: 1600,
      height: 900
    });
  }
  return next;
}

test('accepts multiple complementary images without an arbitrary per-mission cap', () => {
  let session = createLayoutCameraSession(missions, { sessionId: 'test-run' });
  session = addCaptures(session, 'overview', 7);
  assert.equal(getLayoutCameraSessionProgress(session).currentCaptureCount, 7);
  assert.equal(session.missions[0].captures.length, 7);
  assert.equal(session.currentMissionIndex, 0);
});

test('does not advance when the user only confirms; validation is required', () => {
  let session = createLayoutCameraSession(missions);
  session = addCaptures(session, 'overview', 2);
  session = confirmLayoutMissionCaptures(session, 'overview');
  assert.equal(session.currentMissionIndex, 0);
  assert.equal(session.missions[0].status, 'validating');
  assert.equal(getLayoutCameraSessionProgress(session).awaitingValidation, true);
});

test('keeps the current mission open when coverage or readability fails', () => {
  let session = createLayoutCameraSession(missions);
  session = addCaptures(session, 'overview', 3);
  session = confirmLayoutMissionCaptures(session, 'overview');
  session = applyLayoutMissionValidation(session, 'overview', {
    passed: true,
    coverageComplete: false,
    readable: true,
    feedback: 'Falta a parte inferior do Layout.',
    missingAreas: ['parte inferior']
  });
  assert.equal(session.currentMissionIndex, 0);
  assert.equal(session.missions[0].status, 'needs_more_captures');
  assert.equal(session.missions[0].validation.passed, false);
  assert.equal(session.missions[0].captures.length, 3);
});

test('advances only after a positive validation and completes after the last mission', () => {
  let session = createLayoutCameraSession(missions);
  session = addCaptures(session, 'overview', 2);
  session = confirmLayoutMissionCaptures(session, 'overview');
  session = applyLayoutMissionValidation(session, 'overview', {
    passed: true, coverageComplete: true, readable: true
  });
  assert.equal(session.currentMissionIndex, 1);
  assert.equal(session.missions[0].status, 'approved');

  session = addCaptures(session, 'header', 6);
  session = confirmLayoutMissionCaptures(session, 'header');
  session = applyLayoutMissionValidation(session, 'header', {
    passed: true, coverageComplete: true, readable: true
  });
  assert.equal(session.status, 'complete');
  assert.equal(session.missions[1].captures.length, 6);
});

test('does not allow captures for a future mission or duplicate capture IDs', () => {
  const session = createLayoutCameraSession(missions);
  assert.throws(() => addLayoutMissionCapture(session, 'header', { captureId: 'future' }), /missão atualmente aberta/);
  const withOne = addLayoutMissionCapture(session, 'overview', { captureId: 'same' });
  assert.throws(() => addLayoutMissionCapture(withOne, 'overview', { captureId: 'same' }), /já foi registrada/);
});

test('does not allow confirmation without an image or validation before confirmation', () => {
  const session = createLayoutCameraSession(missions);
  assert.throws(() => confirmLayoutMissionCaptures(session, 'overview'), /ao menos uma captura/);
  assert.throws(() => applyLayoutMissionValidation(session, 'overview', { passed: true }), /precisa confirmar/);
});


test('allows the user to add missing images and reconfirm the same mission', () => {
  let session = createLayoutCameraSession(missions);
  session = addCaptures(session, 'overview', 4);
  session = confirmLayoutMissionCaptures(session, 'overview');
  session = applyLayoutMissionValidation(session, 'overview', {
    passed: false,
    coverageComplete: false,
    readable: true,
    feedback: 'A parte inferior não foi enquadrada.',
    missingAreas: ['parte inferior']
  });
  session = addLayoutMissionCapture(session, 'overview', {
    captureId: 'overview-extra',
    contentType: 'image/webp',
    width: 1600,
    height: 900
  });
  assert.equal(session.missions[0].captures.length, 5);
  assert.equal(session.missions[0].status, 'capturing');
  session = confirmLayoutMissionCaptures(session, 'overview');
  session = applyLayoutMissionValidation(session, 'overview', {
    passed: true, coverageComplete: true, readable: true
  });
  assert.equal(session.currentMissionIndex, 1);
  assert.equal(session.missions[0].captures.length, 5);
});

test('session updates are immutable', () => {
  const session = createLayoutCameraSession(missions);
  const next = addLayoutMissionCapture(session, 'overview', { captureId: 'one' });
  assert.equal(session.missions[0].captures.length, 0);
  assert.equal(next.missions[0].captures.length, 1);
});
