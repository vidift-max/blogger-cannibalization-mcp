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

test('tokens OAuth usam AES-256-GCM e falham com chave errada ou conteúdo adulterado', () => {
  const previousKey = process.env.TOKEN_ENCRYPTION_KEY;
  try {
    process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
    const encrypted = encryptSecret('token-de-teste-nao-real');
    assert.ok(encrypted);
    assert.notEqual(encrypted, 'token-de-teste-nao-real');
    assert.equal(decryptSecret(encrypted), 'token-de-teste-nao-real');

    const [iv, tag, ciphertext] = encrypted.split('.');
    const first = ciphertext[0] === 'A' ? 'B' : 'A';
    assert.throws(() => decryptSecret([iv, tag, first + ciphertext.slice(1)].join('.')));

    process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);
    assert.throws(() => decryptSecret(encrypted));
  } finally {
    if (previousKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = previousKey;
  }
});
