import test from 'node:test';
import assert from 'node:assert/strict';
import { isRecoveryCronAuthorized } from '../src/indexing-recovery.js';

test('scheduled recovery endpoint requires a configured token', () => {
  assert.equal(isRecoveryCronAuthorized('token', ''), false);
  assert.equal(isRecoveryCronAuthorized('', 'token'), false);
  assert.equal(isRecoveryCronAuthorized('', ''), false);
});

test('scheduled recovery endpoint accepts only the exact bearer token value', () => {
  assert.equal(isRecoveryCronAuthorized('correct-long-secret', 'correct-long-secret'), true);
  assert.equal(isRecoveryCronAuthorized('wrong-secret', 'correct-long-secret'), false);
  assert.equal(isRecoveryCronAuthorized(' correct-long-secret', 'correct-long-secret'), false);
  assert.equal(isRecoveryCronAuthorized('correct-long-secret ', 'correct-long-secret'), false);
});
