import test from 'node:test';
import assert from 'node:assert/strict';
import { canAcceptCaptureGrant, isValidRemoteControlSnapshot } from '../src/capture-permission-guard.js';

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

test('accepts only remote control snapshots with a known state and non-negative integer revision', () => {
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: 0 }), true);
  assert.equal(isValidRemoteControlSnapshot({ state: 'paused', revision: 12 }), true);
  assert.equal(isValidRemoteControlSnapshot({ state: 'stopped', revision: 13 }), true);
  assert.equal(isValidRemoteControlSnapshot({ state: 'unknown', revision: 14 }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: -1 }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: 1.5 }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running' }), false);
  assert.equal(isValidRemoteControlSnapshot(null), false);
});
