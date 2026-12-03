import test from 'node:test';
import assert from 'node:assert/strict';
import { safeEqual, sha256, randomToken, stripHtml, encryptSecret, decryptSecret } from '../src/security.js';
test('hash é determinístico e tokens são distintos', () => {
  assert.equal(sha256('abc'), sha256('abc'));
  assert.notEqual(randomToken(), randomToken());
});
test('safeEqual rejeita valores diferentes e comprimentos diferentes', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('a', 'aa'), false);
});
test('stripHtml remove tags script e converte texto básico', () => {
  assert.equal(stripHtml('<p>Olá&nbsp;mundo</p><script>alert(1)</script>'), 'Olá mundo');
});

test('AES-256-GCM token encryption round-trips and rejects tampering', () => {
  const previousKey = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  try {
    const encrypted = encryptSecret('oauth-refresh-token-test');
    assert.notEqual(encrypted, 'oauth-refresh-token-test');
    assert.equal(decryptSecret(encrypted), 'oauth-refresh-token-test');

    const parts = encrypted.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    assert.throws(() => decryptSecret(parts.join('.')));
  } finally {
    if (previousKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = previousKey;
  }
});
