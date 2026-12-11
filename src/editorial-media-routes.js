import express from 'express';
import { createHash } from 'node:crypto';
import { pool } from './db.js';
import { getEditorialMediaStorageConfig } from './editorial-media-storage.js';

export const editorialMediaRouter = express.Router();

const hashSession = value => createHash('sha256').update(String(value)).digest('hex');

editorialMediaRouter.get('/readiness', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const sid = req.cookies?.sid;
  if (!sid) return res.status(401).json({ error: 'not_authenticated' });

  try {
    const session = await pool.query(
      `SELECT s.user_id
       FROM user_sessions s
       WHERE s.id_hash=$1 AND s.expires_at>now()
       LIMIT 1`,
      [hashSession(sid)]
    );
    if (!session.rowCount) return res.status(401).json({ error: 'session_expired' });

    const migration = await pool.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema=current_schema()
         AND table_name='editorial_media_assets'`
    );
    const storageConfigured = Boolean(getEditorialMediaStorageConfig());
    return res.json({
      ready: false,
      checks: {
        authenticated: true,
        mediaSchema: migration.rowCount > 0,
        r2Configuration: storageConfigured,
        imageDecoder: false,
        uploadEndpoint: false,
        durablePublicUrl: storageConfigured
      },
      blockers: [
        ...(migration.rowCount ? [] : ['migration_024_not_applied']),
        ...(storageConfigured ? [] : ['r2_not_configured']),
        'image_decoder_not_installed',
        'upload_endpoint_not_implemented'
      ]
    });
  } catch (error) {
    console.error('[editorial-media-readiness]', error?.code || 'readiness_check_failed');
    return res.status(503).json({ error: 'media_readiness_unavailable' });
  }
});
