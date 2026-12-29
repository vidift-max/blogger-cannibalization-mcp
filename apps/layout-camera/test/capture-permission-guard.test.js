import test from 'node:test';
import assert from 'node:assert/strict';
import { canAcceptCaptureGrant } from '../src/capture-permission-guard.js';

test('accepts a screen permission grant only while the handoff is active and running', () => {
  assert.equal(canAcceptCaptureGrant({ remoteControlState: 'running', handoffReady: true }), true);
});

test('rejects a permission grant that arrives after remote pause or stop', () => {
  assert.equal(canAcceptCaptureGrant({ remoteControlState: 'paused', handoffReady: true }), false);
  assert.equal(canAcceptCaptureGrant({ remoteControlState: 'stopped', handoffReady: true }), false);
});

test('rejects a permission grant after the handoff has been revoked or lost', () => {
  assert.equal(canAcceptCaptureGrant({ remoteControlState: 'running', handoffReady: false }), false);
  assert.equal(canAcceptCaptureGrant({ remoteControlState: 'unknown', handoffReady: true }), false);
});
