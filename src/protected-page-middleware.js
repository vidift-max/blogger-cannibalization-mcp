const PUBLIC_HTML_PATHS = new Set(['/', '/index.html']);

export function createProtectedPageMiddleware({ query, sha256 }) {
  if (typeof query !== 'function' || typeof sha256 !== 'function') {
    throw new TypeError('protected_page_dependencies_required');
  }

  return async function protectInternalHtml(req, res, next) {
    const path = String(req.path || '/');
    if (!['GET', 'HEAD'].includes(req.method) || !path.toLowerCase().endsWith('.html') || PUBLIC_HTML_PATHS.has(path)) {
      return next();
    }

    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    const sid = req.cookies?.sid;
    if (typeof sid !== 'string' || sid.length < 32 || sid.length > 512) {
      return res.redirect(303, '/');
    }

    try {
      const session = await query(
        `SELECT 1
         FROM user_sessions s
         JOIN app_users u ON u.id=s.user_id
         WHERE s.id_hash=$1 AND s.expires_at>now()
         LIMIT 1`,
        [sha256(sid)]
      );
      if (!session?.rowCount) {
        res.clearCookie('sid', { path: '/' });
        res.clearCookie('csrf', { path: '/' });
        return res.redirect(303, '/');
      }
      return next();
    } catch {
      // Fail closed: an unavailable session store must never expose an internal page.
      return res.status(503).type('text/plain').send('Não foi possível validar sua sessão. Tente novamente em instantes.');
    }
  };
}
