import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOGGER_READONLY_SCOPE,
  BLOGGER_WRITE_SCOPE,
  normalizeOAuthScopes,
  mergeOAuthScopes,
  hasBloggerReadScope,
  hasBloggerWriteScope
} from '../src/blogger-oauth-scopes.js';

test('Blogger read scope accepts read-only consent and existing write consent', () => {
  assert.equal(hasBloggerReadScope([BLOGGER_READONLY_SCOPE]), true);
  assert.equal(hasBloggerReadScope([BLOGGER_WRITE_SCOPE]), true);
  assert.equal(hasBloggerReadScope([]), false);
});

test('Blogger write scope is never implied by read-only consent', () => {
  assert.equal(hasBloggerWriteScope([BLOGGER_READONLY_SCOPE]), false);
  assert.equal(hasBloggerWriteScope([BLOGGER_WRITE_SCOPE]), true);
});

test('OAuth scope normalization handles arrays, strings, whitespace and duplicates', () => {
  assert.deepEqual(normalizeOAuthScopes([BLOGGER_READONLY_SCOPE, '', BLOGGER_READONLY_SCOPE]), [BLOGGER_READONLY_SCOPE]);
  assert.deepEqual(normalizeOAuthScopes('openid  email openid'), ['openid', 'email']);
});

test('new OAuth grants are merged without dropping previously granted scopes', () => {
  assert.deepEqual(
    mergeOAuthScopes([BLOGGER_WRITE_SCOPE, 'openid'], [BLOGGER_READONLY_SCOPE, 'openid']),
    [BLOGGER_WRITE_SCOPE, 'openid', BLOGGER_READONLY_SCOPE]
  );
});
