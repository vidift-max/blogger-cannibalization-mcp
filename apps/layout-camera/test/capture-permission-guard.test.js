import test from 'node:test';
import assert from 'node:assert/strict';
import { canAcceptCaptureGrant, isValidRemoteControlSnapshot, evaluateRemoteControlSnapshot } from '../src/capture-permission-guard.js';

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
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: null }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: '' }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: '   ' }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running', revision: true }), false);
  assert.equal(isValidRemoteControlSnapshot({ state: 'running' }), false);
  assert.equal(isValidRemoteControlSnapshot(null), false);
});


test('accepts only strictly newer remote control revisions', () => {
  assert.deepEqual(
    evaluateRemoteControlSnapshot({ state: 'paused', revision: 5 }, { lastRevision: 4, currentState: 'running' }),
    { accepted: true, revision: 5, previousState: 'running', state: 'paused', changed: true }
  );
  assert.deepEqual(
    evaluateRemoteControlSnapshot({ state: 'paused', revision: 5 }, { lastRevision: 5, currentState: 'paused' }),
    { accepted: false, unchanged: true, reason: 'unchanged' }
  );
});

test('rejects stale or conflicting remote control revisions without changing local state', () => {
  assert.equal(evaluateRemoteControlSnapshot(
    { state: 'running', revision: 4 }, { lastRevision: 5, currentState: 'paused' }
  ).reason, 'stale_revision');
  assert.equal(evaluateRemoteControlSnapshot(
    { state: 'stopped', revision: 5 }, { lastRevision: 5, currentState: 'paused' }
  ).reason, 'conflicting_revision');
});

test('fails closed on malformed revision history or unknown current state', () => {
  assert.equal(evaluateRemoteControlSnapshot(
    { state: 'running', revision: 6 }, { lastRevision: -2, currentState: 'running' }
  ).reason, 'invalid_snapshot');
  assert.equal(evaluateRemoteControlSnapshot(
    { state: 'running', revision: 6 }, { lastRevision: 5, currentState: 'unknown' }
  ).reason, 'invalid_snapshot');
});
