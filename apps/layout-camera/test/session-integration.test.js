import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLayoutCameraSession,
  addLayoutMissionCapture,
  confirmLayoutMissionCaptures,
  getLayoutCameraSessionProgress
} from '../../../src/layout-camera-session.js';

test('companion session accepts complementary captures and never advances on confirmation alone', () => {
  const missions = [
    { id: 'overview', title: 'Layout inteiro', instruction: 'Capture o Layout inteiro.' },
    { id: 'header', title: 'Cabeçalho', instruction: 'Capture o cabeçalho.' }
  ];
  let session = createLayoutCameraSession(missions, { sessionId: 'companion-test' });
  for (let index = 0; index < 8; index += 1) {
    session = addLayoutMissionCapture(session, 'overview', {
      captureId: 'overview-' + index,
      contentType: 'image/webp',
      width: 1600,
      height: 900
    });
  }
  session = confirmLayoutMissionCaptures(session, 'overview');
  const progress = getLayoutCameraSessionProgress(session);
  assert.equal(progress.currentCaptureCount, 8);
  assert.equal(progress.awaitingValidation, true);
  assert.equal(session.currentMissionIndex, 0);
  assert.equal(session.missions[0].status, 'validating');
});
