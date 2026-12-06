import { decryptSecret } from './security.js';

// Returns metadata only. Never returns ciphertext or decrypted token contents.
export function inspectEncryptedSecret(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return {
      present: false,
      formatValid: false,
      ivBytes: 0,
      authTagBytes: 0,
      ciphertextBytes: 0,
      decryptable: null
    };
  }

  const parts = value.split('.');
  const alphabetValid = parts.length === 3 &&
    parts.every(part => /^[A-Za-z0-9_-]+$/.test(part));
  const decoded = alphabetValid
    ? parts.map(part => Buffer.from(part, 'base64url'))
    : [];
  const [iv, tag, ciphertext] = decoded;
  const formatValid = Boolean(
    alphabetValid &&
    iv.length === 12 &&
    tag.length === 16 &&
    ciphertext.length > 0
  );

  let decryptable = false;
  if (formatValid) {
    try {
      const plaintext = decryptSecret(value);
      decryptable = typeof plaintext === 'string' && plaintext.length > 0;
    } catch {
      decryptable = false;
    }
  }

  return {
    present: true,
    formatValid,
    ivBytes: iv?.length || 0,
    authTagBytes: tag?.length || 0,
    ciphertextBytes: ciphertext?.length || 0,
    decryptable
  };
}
