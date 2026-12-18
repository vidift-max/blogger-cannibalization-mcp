import { sha256, safeEqual } from './security.js';

export function createCurrentUserMiddleware({ query }) {
  if (typeof query !== 'function') throw new TypeError('session_query_required');
  return async function currentUser(req, res, next) {
    try {
      const sid = req.cookies?.sid;
      if (!sid) return res.status(401).json({ error: 'not_authenticated' });
      const result = await query(
        `SELECT u.id,u.email,u.display_name,s.csrf_hash
         FROM user_sessions s
         JOIN app_users u ON u.id=s.user_id
         WHERE s.id_hash=$1 AND s.expires_at>now()`,
        [sha256(sid)]
      );
      if (!result.rowCount) return res.status(401).json({ error: 'session_expired' });
      req.user = result.rows[0];
      req.sessionHash = sha256(sid);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function createRequireCsrf() {
  return function requireCsrf(req, res, next) {
    const token = req.get('x-csrf-token') || req.body?._csrf;
    if (!token || !safeEqual(sha256(token), req.user?.csrf_hash || '')) {
      return res.status(403).json({ error: 'csrf_invalid' });
    }
    return next();
  };
}
