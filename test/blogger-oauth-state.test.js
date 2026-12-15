import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBloggerWriteOAuthState,
  verifyBloggerWriteOAuthState
} from '../src/blogger-oauth-state.js';

const key = Buffer.alloc(32, 7);
const sessionHash = 'a'.repeat(64);
const nonce = 'n'.repeat(43);

test('Blogger write OAuth state is signed, session-bound and time-limited', () => {
  const now = 1_800_000_000_000;
  const state = createBloggerWriteOAuthState({
    userId: 42, sessionHash, key, issuedAt: now, nonce
  });
  assert.deepEqual(verifyBloggerWriteOAuthState(state, key, now), {
    userId: '42', sessionHash, issuedAt: now, nonce
  });
  assert.equal(verifyBloggerWriteOAuthState(state, Buffer.alloc(32, 8), now), null);
  assert.equal(verifyBloggerWriteOAuthState(state, key, now + 10 * 60 * 1000 + 1), null);
  assert.equal(verifyBloggerWriteOAuthState(state, key, now - 1), null);
});

test('Blogger write OAuth state rejects tampering and malformed bindings', () => {
  const now = 1_800_000_000_000;
  const state = createBloggerWriteOAuthState({
    userId: 42, sessionHash, key, issuedAt: now, nonce
  });
  assert.equal(verifyBloggerWriteOAuthState(state.replace('.42.', '.43.'), key, now), null);
  assert.equal(verifyBloggerWriteOAuthState(state.replace(sessionHash, 'b'.repeat(64)), key, now), null);
  assert.equal(verifyBloggerWriteOAuthState('bloggerwrite.invalid', key, now), null);
  assert.throws(() => createBloggerWriteOAuthState({
    userId: 42, sessionHash: 'bad', key, issuedAt: now, nonce
  }), /oauth_session_hash_invalid/);
});
