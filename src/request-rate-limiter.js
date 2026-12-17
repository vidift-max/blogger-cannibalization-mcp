import { createHmac } from 'node:crypto';
import { getTokenEncryptionKey } from './security.js';

let cleanupCounter = 0;

export function createPostgresRateLimiter({
  pool,
  scope,
  limit,
  identity,
  errorCode = 'rate_limit_exceeded',
  windowSeconds = 60,
  skip = () => false,
  hashIdentity = value => createHmac('sha256', getTokenEncryptionKey()).update(String(value)).digest('hex')
} = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('rate_limit_pool_required');
  if (typeof scope !== 'string' || !/^[a-z0-9:_-]{1,80}$/.test(scope)) throw new Error('rate_limit_scope_invalid');
  if (!Number.isInteger(limit) || limit < 1) throw new Error('rate_limit_limit_invalid');
  if (typeof identity !== 'function') throw new Error('rate_limit_identity_required');
  if (typeof hashIdentity !== 'function') throw new Error('rate_limit_hash_function_required');
  if (!Number.isInteger(windowSeconds) || windowSeconds !== 60) throw new Error('rate_limit_window_must_be_60_seconds');

  return async function postgresRateLimit(req, res, next) {
    try {
      if (skip(req)) return next();
      const rawIdentity = identity(req);
      if (rawIdentity === null || rawIdentity === undefined || String(rawIdentity).length === 0) {
        return res.status(401).json({ error: 'rate_limit_identity_missing' });
      }
      // Store only a one-way digest, never the raw IP, user, client, or grant ID.
      const subjectHash = hashIdentity(String(rawIdentity));
      if (typeof subjectHash !== 'string' || !/^[a-f0-9]{64}$/.test(subjectHash)) {
        throw new Error('rate_limit_identity_hash_invalid');
      }
      const result = await pool.query(
        `INSERT INTO request_rate_limit_buckets
         (scope,subject_hash,window_start,request_count,updated_at)
         VALUES ($1,$2,date_trunc('minute',now()),1,now())
         ON CONFLICT(scope,subject_hash,window_start) DO UPDATE SET
          request_count=request_rate_limit_buckets.request_count+1,
          updated_at=now()
         RETURNING request_count,window_start`,
        [scope, subjectHash]
      );
      if (!result.rowCount) throw new Error('rate_limit_counter_unavailable');
      const count = Number(result.rows[0].request_count);
      if (!Number.isSafeInteger(count) || count < 1) throw new Error('rate_limit_counter_invalid');

      cleanupCounter += 1;
      if (cleanupCounter >= 1000) {
        cleanupCounter = 0;
        // Old fixed-minute buckets are operational state; cleanup is best effort.
        void pool.query(
          "DELETE FROM request_rate_limit_buckets WHERE window_start < now() - interval '10 minutes'"
        ).catch(() => {});
      }

      res.setHeader('RateLimit-Limit', String(limit));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - count)));
      if (count > limit) {
        const start = new Date(result.rows[0].window_start).getTime();
        const retryAfter = Number.isFinite(start)
          ? Math.max(1, Math.ceil((start + windowSeconds * 1000 - Date.now()) / 1000))
          : windowSeconds;
        res.setHeader('Retry-After', String(retryAfter));
        return res.status(429).json({ error: errorCode });
      }
      return next();
    } catch {
      // Protected routes fail closed when the shared limiter is unavailable.
      return res.status(503).json({ error: 'rate_limit_store_unavailable' });
    }
  };
}
