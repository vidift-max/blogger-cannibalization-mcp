import crypto from 'node:crypto';

const MAX_AGE_MS = 10 * 60 * 1000;

export function createBloggerWriteOAuthState({ userId, sessionHash, key, issuedAt = Date.now(), nonce }) {
  if (!/^[1-9]\\d*$/.test(String(userId))) throw new Error('oauth_user_id_invalid');
  if (!/^[a-f0-9]{64}$/.test(String(sessionHash))) throw new Error('oauth_session_hash_invalid');
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('oauth_state_key_invalid');
  if (!/^[A-Za-z0-9_-]{40,}$/.test(String(nonce))) throw new Error('oauth_nonce_invalid');
  const payload = `bloggerwrite.${userId}.${sessionHash}.${issuedAt}.${nonce}`;
  const signature = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyBloggerWriteOAuthState(state, key, now = Date.now()) {
  if (typeof state !== 'string' || !Buffer.isBuffer(key) || key.length !== 32) return null;
  const parts = state.split('.');
  if (parts.length !== 6 || parts[0] !== 'bloggerwrite') return null;
  const [, userId, sessionHash, issuedAt, nonce, signature] = parts;
  if (!/^[1-9]\\d*$/.test(userId) || !/^[a-f0-9]{64}$/.test(sessionHash) ||
      !/^\\d{13}$/.test(issuedAt) || !/^[A-Za-z0-9_-]{40,}$/.test(nonce) ||
      !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const age = now - Number(issuedAt);
  if (age < 0 || age > MAX_AGE_MS) return null;
  const payload = parts.slice(0, 5).join('.');
  const expected = crypto.createHmac('sha256', key).update(payload).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  return { userId, sessionHash, issuedAt: Number(issuedAt), nonce };
}
