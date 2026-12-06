import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret } from '../src/security.js';
import { inspectEncryptedSecret } from '../src/oauth-diagnostics.js';

test('reports missing encrypted tokens without attempting decryption', () => {
  assert.deepEqual(inspectEncryptedSecret(null), {
    present: false,
    formatValid: false,
    ivBytes: 0,
    authTagBytes: 0,
    ciphertextBytes: 0,
    decryptable: null
  });
});

test('reports valid encrypted token metadata without exposing plaintext', () => {
  const prior = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  try {
    const encrypted = encryptSecret('test-refresh-token');
    const result = inspectEncryptedSecret(encrypted);
    assert.equal(result.present, true);
    assert.equal(result.formatValid, true);
    assert.equal(result.ivBytes, 12);
    assert.equal(result.authTagBytes, 16);
    assert.ok(result.ciphertextBytes > 0);
    assert.equal(result.decryptable, true);
    assert.equal(JSON.stringify(result).includes('test-refresh-token'), false);
  } finally {
    if (prior === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prior;
  }
});

test('reports decryption failure when the active key does not match', () => {
  const prior = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);
  try {
    const encrypted = encryptSecret('test-refresh-token');
    process.env.TOKEN_ENCRYPTION_KEY = 'c'.repeat(64);
    const result = inspectEncryptedSecret(encrypted);
    assert.equal(result.formatValid, true);
    assert.equal(result.decryptable, false);
  } finally {
    if (prior === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = prior;
  }
});
