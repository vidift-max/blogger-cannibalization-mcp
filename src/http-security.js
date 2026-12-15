import { timingSafeEqual } from 'node:crypto';

export function isAuthorized(req, token, isProduction) {
  if (!token) return !isProduction;
  const supplied = Buffer.from(req.headers.authorization || '', 'utf8');
  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.method !== 'POST') return undefined;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('Request body exceeds configured size limit.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('Invalid JSON request body.');
    error.statusCode = 400;
    throw error;
  }
}
