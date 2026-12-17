import express from 'express';
import multer from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { currentUser, requireCsrf } from './routes.js';
import {
  getEditorialMediaStorageConfig,
  putEditorialMediaObject,
  deleteEditorialMediaObject,
  getEditorialPrivateCaptureStorageConfig,
  putPrivateEditorialCaptureObject,
  getPrivateEditorialCaptureObject
} from './editorial-media-storage.js';

export const editorialMediaRouter = express.Router();

const hashSession = value => createHash('sha256').update(String(value)).digest('hex');
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const decoder = async () => {
  try {
    const module = await import('sharp');
    return module.default || module;
  } catch {
    return null;
  }
};

const MAX_MULTIPART_FIELDS = 6;
const MAX_MULTIPART_FIELD_BYTES = 64 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  // Guided capture sends six scalar fields alongside its single image file.
  // Evidence JSON can exceed 2 KB for themes with many widgets.
  limits: { fileSize: MAX_BYTES, files: 1, fields: MAX_MULTIPART_FIELDS, fieldSize: MAX_MULTIPART_FIELD_BYTES }
});

function parseMediaUpload(req, res, next) {
  upload.single('file')(req, res, error => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'editorial_media_file_too_large', maxBytes: MAX_BYTES });
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'editorial_media_file_invalid' });
    }
    return res.status(400).json({ error: 'editorial_media_multipart_invalid' });
  });
}

function sniffImageMime(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function validateImageBytes(buffer) {
  const sharp = await decoder();
  if (!sharp) throw new Error('editorial_image_decoder_unavailable');
  const signatureMime = sniffImageMime(buffer);
  if (!signatureMime) throw new Error('editorial_image_format_unsupported');
  const image = sharp(buffer, { failOn: 'error', limitInputPixels: MAX_PIXELS, animated: false }).rotate();
  const metadata = await image.metadata();
  const formats = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  const mimeType = formats[metadata.format];
  if (!mimeType || mimeType !== signatureMime) throw new Error('editorial_image_format_mismatch');
  if (metadata.pages && metadata.pages > 1) throw new Error('editorial_image_animation_not_supported');
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) ||
      metadata.width < 1 || metadata.height < 1 ||
      metadata.width > 20000 || metadata.height > 20000 ||
      metadata.width * metadata.height > MAX_PIXELS) {
    throw new Error('editorial_image_dimensions_invalid');
  }
  // Re-encode in the detected format. Sharp strips EXIF/IPTC/XMP metadata by default.
  // Applying orientation before encoding also normalizes the stored pixel dimensions.
  const encoded = await image.toFormat(metadata.format).toBuffer({ resolveWithObject: true });
  if (!encoded.data?.length || encoded.data.length > MAX_BYTES) {
    throw new Error('editorial_image_encoded_size_invalid');
  }
  return {
    mimeType,
    width: encoded.info.width,
    height: encoded.info.height,
    buffer: encoded.data,
    byteSize: encoded.data.length
  };
}

const CAPTURE_MAX_BYTES = 5 * 1024 * 1024;
const CAPTURE_MAX_PER_BLOG = 100;
const CAPTURE_MAX_BLOG_BYTES = 100 * 1024 * 1024;
const CAPTURE_MAX_USER_BYTES = 500 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseEvidence(value) {
  let evidence;
  try { evidence = typeof value === 'string' ? JSON.parse(value) : value; }
  catch { return null; }
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return null;
  const entries = Object.entries(evidence);
  if (entries.length > 500) return null;
  for (const [key, state] of entries) {
    if (!key || key.length > 180 || !['visible','not_visible','uncertain'].includes(state)) return null;
  }
  return evidence;
}

async function reconcileStaleCaptureReservations({ userId, config }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7319052026))',
      [String(userId)]
    );
    const stale = await client.query(
      `SELECT upload_id,object_key
       FROM guided_layout_capture_reservations
       WHERE user_id=$1 AND created_at < now() - interval '24 hours'
       ORDER BY created_at
       LIMIT 20
       FOR UPDATE SKIP LOCKED`,
      [userId]
    );
    for (const row of stale.rows) {
      // Delete only the exact private key recorded for this user's reservation.
      // Storage DELETE treats 404 as success, so retries are idempotent.
      await deleteEditorialMediaObject({ config, objectKey: row.object_key });
      await client.query(
        'DELETE FROM guided_layout_capture_reservations WHERE upload_id=$1 AND user_id=$2',
        [row.upload_id, userId]
      );
    }
    await client.query('COMMIT');
    return stale.rowCount;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function selectedCaptureBlog(userId, blogId) {
  const result = await pool.query(
    `SELECT b.id FROM editorial_selected_blogs s
     JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
     WHERE s.user_id=$1 AND s.blog_id=$2 LIMIT 1`,
    [userId, blogId]
  );
  return result.rowCount > 0;
}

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
      `SELECT
         EXISTS (SELECT 1 FROM information_schema.tables
                 WHERE table_schema=current_schema() AND table_name='editorial_media_assets') AS table_ready,
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema=current_schema() AND table_name='editorial_media_assets'
                   AND column_name='slot_confirmed') AS slot_confirmation_ready`
    );
    const mediaSchemaReady = migration.rows[0]?.table_ready === true &&
      migration.rows[0]?.slot_confirmation_ready === true;
    const storageConfigured = Boolean(getEditorialMediaStorageConfig());
    const imageDecoder = Boolean(await decoder());
    const checks = {
      authenticated: true,
      mediaSchema: mediaSchemaReady,
      r2Configuration: storageConfigured,
      imageDecoder,
      uploadEndpoint: true,
      durablePublicUrl: storageConfigured
    };
    const blockers = [
      ...(migration.rows[0]?.table_ready ? [] : ['migration_024_not_applied']),
      ...(migration.rows[0]?.slot_confirmation_ready ? [] : ['migration_029_not_applied']),
      ...(checks.r2Configuration ? [] : ['r2_not_configured']),
      ...(checks.imageDecoder ? [] : ['image_decoder_not_installed'])
    ];
    const ready = Object.values(checks).every(Boolean);
    return res.json({ ready, checks, blockers });
  } catch (error) {
    console.error('[editorial-media-readiness]', error?.code || 'readiness_check_failed');
    return res.status(503).json({ error: 'media_readiness_unavailable' });
  }
});


editorialMediaRouter.get('/guided-captures/readiness', currentUser, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  try {
    const schema = await pool.query(
      `SELECT
        to_regclass(current_schema() || '.guided_layout_captures') IS NOT NULL AS captures_ready,
        to_regclass(current_schema() || '.guided_layout_mission_progress') IS NOT NULL AS progress_ready,
        to_regclass(current_schema() || '.guided_layout_capture_reservations') IS NOT NULL AS reservations_ready`
    );
    const checks = {
      capturesSchema: schema.rows[0]?.captures_ready === true,
      progressSchema: schema.rows[0]?.progress_ready === true,
      reservationSchema: schema.rows[0]?.reservations_ready === true,
      privateObjectStorage: Boolean(getEditorialPrivateCaptureStorageConfig())
    };
    return res.json({
      ready: Object.values(checks).every(Boolean),
      mode: Object.values(checks).every(Boolean) ? 'central_private' : 'local_only',
      checks,
      blockers: [
        ...(!checks.capturesSchema || !checks.progressSchema ? ['migration_038_not_applied'] : []),
        ...(!checks.reservationSchema ? ['migration_039_not_applied'] : []),
        ...(!checks.privateObjectStorage ? ['private_object_storage_not_configured'] : [])
      ],
      limits: { maxFileBytes: CAPTURE_MAX_BYTES, maxCapturesPerBlog: CAPTURE_MAX_PER_BLOG, maxBytesPerBlog: CAPTURE_MAX_BLOG_BYTES, maxBytesPerUser: CAPTURE_MAX_USER_BYTES }
    });
  } catch (error) {
    console.error('[guided-capture-readiness]', error?.code || 'readiness_failed');
    return res.status(503).json({ error: 'guided_capture_readiness_unavailable' });
  }
});

editorialMediaRouter.get('/guided-captures', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.query.blogId || '');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const [captures, progress] = await Promise.all([
      pool.query(
        `SELECT id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,created_at
         FROM guided_layout_captures
         WHERE user_id=$1 AND blog_id=$2 AND status='ready'
         ORDER BY created_at ASC,capture_order ASC`,
        [req.user.id, blogId]
      ),
      pool.query(
        `SELECT mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at
         FROM guided_layout_mission_progress
         WHERE user_id=$1 AND blog_id=$2
         ORDER BY updated_at ASC`,
        [req.user.id, blogId]
      )
    ]);
    return res.json({ mode: 'central_private', captures: captures.rows, progress: progress.rows });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-list]', error?.code || 'list_failed');
    return res.status(503).json({ error: 'guided_capture_list_failed' });
  }
});

editorialMediaRouter.post('/guided-captures', currentUser, requireCsrf, parseMediaUpload, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const missionId = String(req.body?.missionId || '');
  const missionTitle = String(req.body?.missionTitle || '').trim();
  const order = Number(req.body?.order);
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence || '{}');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) || !missionTitle || missionTitle.length > 180) return res.status(400).json({ error: 'guided_capture_mission_invalid' });
  if (!Number.isInteger(order) || order < 1 || order > 6) return res.status(400).json({ error: 'guided_capture_order_invalid' });
  if (!/^[a-f0-9]{64}$/.test(architectureFingerprint) || !evidence) return res.status(400).json({ error: 'guided_capture_evidence_invalid' });
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'editorial_media_file_required' });
  if (req.file.size > CAPTURE_MAX_BYTES) return res.status(413).json({ error: 'guided_capture_file_too_large', maxBytes: CAPTURE_MAX_BYTES });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });

  let image;
  try { image = await validateImageBytes(req.file.buffer); }
  catch (error) {
    const code = String(error?.message || '');
    if (code === 'editorial_image_decoder_unavailable') return res.status(503).json({ error: 'image_decoder_not_installed' });
    if (code.startsWith('editorial_image_')) return res.status(422).json({ error: code });
    return res.status(422).json({ error: 'guided_capture_image_invalid' });
  }
  if (image.mimeType !== 'image/webp' || image.byteSize > CAPTURE_MAX_BYTES ||
      image.width < 800 || image.height < 450 || image.width > 1920 || image.height > 1920) {
    return res.status(422).json({ error: 'guided_capture_image_constraints_invalid' });
  }

  const digest = createHash('sha256').update(image.buffer).digest('hex');
  const id = randomUUID();
  const objectKey = 'users/' + req.user.id + '/blogs/' + blogId + '/layout-captures/' + id + '.webp';
  let stored = false;
  let putAttempted = false;
  let finalizeCommitAttempted = false;
  let reservationCreated = false;
  try {
    // Reconcile only this account's old, persisted reservations. Never list the
    // bucket or infer keys; each delete uses a key recorded in our own DB.
    await reconcileStaleCaptureReservations({ userId: req.user.id, config });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // A per-user transaction lock serializes quota reservations across all
      // application instances, not merely within one Node process.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7319052026))',
        [String(req.user.id)]
      );
      const selected = await client.query(
        `SELECT s.blog_id
         FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         WHERE s.user_id=$1 AND s.blog_id=$2
         FOR UPDATE OF s,b`,
        [req.user.id, blogId]
      );
      if (!selected.rowCount) {
        const error = new Error('guided_capture_blog_not_selected');
        error.code = 'GUIDED_CAPTURE_BLOG_NOT_SELECTED';
        throw error;
      }

      const existing = await client.query(
        `SELECT
          EXISTS (SELECT 1 FROM guided_layout_captures
                  WHERE user_id=$1 AND blog_id=$2 AND sha256=$3) AS duplicate_hash,
          EXISTS (SELECT 1 FROM guided_layout_captures
                  WHERE user_id=$1 AND blog_id=$2 AND mission_id=$4 AND capture_order=$5) AS order_conflict`,
        [req.user.id, blogId, digest, missionId, order]
      );
      if (existing.rows[0]?.duplicate_hash) {
        const error = new Error('guided_capture_duplicate');
        error.code = 'GUIDED_CAPTURE_DUPLICATE';
        throw error;
      }
      if (existing.rows[0]?.order_conflict) {
        const error = new Error('guided_capture_order_conflict');
        error.code = 'GUIDED_CAPTURE_ORDER_CONFLICT';
        throw error;
      }

      const quota = await client.query(
        `SELECT
          ((SELECT COUNT(*) FROM guided_layout_captures WHERE user_id=$1 AND status='ready') +
           (SELECT COUNT(*) FROM guided_layout_capture_reservations WHERE user_id=$1))::int AS total_count,
          ((SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_captures WHERE user_id=$1 AND status='ready') +
           (SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_capture_reservations WHERE user_id=$1))::bigint AS total_bytes,
          ((SELECT COUNT(*) FROM guided_layout_captures WHERE user_id=$1 AND blog_id=$2 AND status='ready') +
           (SELECT COUNT(*) FROM guided_layout_capture_reservations WHERE user_id=$1 AND blog_id=$2))::int AS blog_count,
          ((SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_captures WHERE user_id=$1 AND blog_id=$2 AND status='ready') +
           (SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_capture_reservations WHERE user_id=$1 AND blog_id=$2))::bigint AS blog_bytes,
          ((SELECT COUNT(*) FROM guided_layout_captures WHERE user_id=$1 AND blog_id=$2 AND mission_id=$3 AND status='ready') +
           (SELECT COUNT(*) FROM guided_layout_capture_reservations WHERE user_id=$1 AND blog_id=$2 AND mission_id=$3))::int AS mission_count`,
        [req.user.id, blogId, missionId]
      );
      const q = quota.rows[0];
      if (Number(q.blog_count) >= CAPTURE_MAX_PER_BLOG ||
          Number(q.blog_bytes) + image.byteSize > CAPTURE_MAX_BLOG_BYTES ||
          Number(q.total_bytes) + image.byteSize > CAPTURE_MAX_USER_BYTES) {
        const error = new Error('guided_capture_storage_quota_reached');
        error.code = 'GUIDED_CAPTURE_QUOTA_REACHED';
        throw error;
      }
      const missionCount = Number(q.mission_count || 0);
      if (missionCount >= 6) {
        const error = new Error('guided_capture_mission_limit_reached');
        error.code = 'GUIDED_CAPTURE_MISSION_LIMIT';
        throw error;
      }
      await client.query(
        `INSERT INTO guided_layout_capture_reservations
         (upload_id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,byte_size,sha256,architecture_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, req.user.id, blogId, missionId, missionTitle, order, objectKey,
          image.byteSize, digest, architectureFingerprint]
      );
      reservationCreated = true;
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }

    putAttempted = true;
    await putPrivateEditorialCaptureObject({ config, objectKey, contentType: 'image/webp', body: image.buffer });
    stored = true;

    const finalize = await pool.connect();
    let inserted;
    try {
      await finalize.query('BEGIN');
      await finalize.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7319052026))',
        [String(req.user.id)]
      );
      const selected = await finalize.query(
        `SELECT s.blog_id FROM editorial_selected_blogs s
         JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
         WHERE s.user_id=$1 AND s.blog_id=$2
         FOR UPDATE OF s,b`,
        [req.user.id, blogId]
      );
      if (!selected.rowCount) {
        const error = new Error('guided_capture_blog_not_selected');
        error.code = 'GUIDED_CAPTURE_BLOG_NOT_SELECTED';
        throw error;
      }
      const reservation = await finalize.query(
        `SELECT * FROM guided_layout_capture_reservations
         WHERE upload_id=$1 AND user_id=$2 AND blog_id=$3
         FOR UPDATE`,
        [id, req.user.id, blogId]
      );
      if (!reservation.rowCount) {
        const error = new Error('guided_capture_reservation_missing');
        error.code = 'GUIDED_CAPTURE_RESERVATION_MISSING';
        throw error;
      }
      const saved = reservation.rows[0];
      const result = await finalize.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,mime_type,byte_size,width,height,sha256,architecture_fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'image/webp',$8,$9,$10,$11,$12)
         RETURNING id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,created_at`,
        [id, req.user.id, saved.blog_id, saved.mission_id, saved.mission_title,
          saved.capture_order, saved.object_key, saved.byte_size, image.width, image.height,
          saved.sha256, saved.architecture_fingerprint]
      );
      await finalize.query(
        'DELETE FROM guided_layout_capture_reservations WHERE upload_id=$1 AND user_id=$2',
        [id, req.user.id]
      );
      finalizeCommitAttempted = true;
      await finalize.query('COMMIT');
      reservationCreated = false;
      inserted = result.rows[0];
    } catch (error) {
      try { await finalize.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      finalize.release();
    }
    return res.status(201).json({ capture: inserted });
  } catch (error) {
    // A failed COMMIT response is ambiguous: PostgreSQL may have committed
    // even if the connection was lost before the acknowledgement arrived.
    // Preserve the object and reservation rather than deleting an object
    // that may already belong to a committed capture.
    if (finalizeCommitAttempted) {
      console.error('[guided-capture-finalize] commit_outcome_ambiguous');
      return res.status(503).json({ error: 'guided_capture_finalize_outcome_unknown' });
    }
    let objectCleanupSucceeded = !putAttempted;
    if (stored) {
      try {
        await deleteEditorialMediaObject({ config, objectKey });
        objectCleanupSucceeded = true;
      } catch {
        // Keep the durable reservation so the stale-reservation reconciler can
        // retry the exact object key later; do not lose the orphan's identity.
        console.error('[guided-capture-cleanup] orphan_object_cleanup_failed');
      }
    }
    if (reservationCreated && objectCleanupSucceeded) {
      try {
        await pool.query(
          'DELETE FROM guided_layout_capture_reservations WHERE upload_id=$1 AND user_id=$2',
          [id, req.user.id]
        );
      } catch {
        console.error('[guided-capture-cleanup] reservation_cleanup_failed');
      }
    }
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    if (error?.code === 'GUIDED_CAPTURE_BLOG_NOT_SELECTED') return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    if (error?.code === 'GUIDED_CAPTURE_QUOTA_REACHED') return res.status(413).json({ error: 'guided_capture_storage_quota_reached' });
    if (error?.code === 'GUIDED_CAPTURE_MISSION_LIMIT') return res.status(409).json({ error: 'guided_capture_mission_limit_reached' });
    if (error?.code === 'GUIDED_CAPTURE_DUPLICATE') return res.status(409).json({ error: 'guided_capture_duplicate' });
    if (error?.code === 'GUIDED_CAPTURE_ORDER_CONFLICT') return res.status(409).json({ error: 'guided_capture_order_conflict' });
    if (error?.code === 'GUIDED_CAPTURE_RESERVATION_MISSING') return res.status(503).json({ error: 'guided_capture_reservation_missing' });
    if (error?.code === '23505' && ['guided_layout_capture_reservations_no_duplicate_hash','guided_layout_captures_no_duplicate_hash'].includes(error?.constraint)) {
      return res.status(409).json({ error: 'guided_capture_duplicate' });
    }
    if (error?.code === '23505' && ['guided_layout_capture_reservations_mission_order_unique','guided_layout_captures_mission_order_unique'].includes(error?.constraint)) {
      return res.status(409).json({ error: 'guided_capture_order_conflict' });
    }
    if (error?.code === '23505') return res.status(409).json({ error: 'guided_capture_conflict' });
    console.error('[guided-capture-upload]', error?.code || 'upload_failed');
    return res.status(503).json({ error: 'guided_capture_upload_failed' });
  }
});

editorialMediaRouter.put('/guided-captures/progress', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const missionId = String(req.body?.missionId || '');
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence);
  const nextIndex = Number(req.body?.nextIndex);
  if (!/^[1-9]\d*$/.test(blogId) || !/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) ||
      !/^[a-f0-9]{64}$/.test(architectureFingerprint) || !evidence || !Object.keys(evidence).length ||
      !Number.isInteger(nextIndex) || nextIndex < 1 || nextIndex > 30) {
    return res.status(400).json({ error: 'guided_capture_progress_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const evidenceCapture = await pool.query(
      `SELECT 1 FROM guided_layout_captures
       WHERE user_id=$1 AND blog_id=$2 AND mission_id=$3
         AND architecture_fingerprint=$4 AND status='ready'
       LIMIT 1`,
      [req.user.id, blogId, missionId, architectureFingerprint]
    );
    if (!evidenceCapture.rowCount) {
      return res.status(409).json({ error: 'guided_capture_progress_requires_capture' });
    }
    const saved = await pool.query(
      `INSERT INTO guided_layout_mission_progress
       (user_id,blog_id,mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,now(),now())
       ON CONFLICT(user_id,blog_id,mission_id) DO UPDATE SET
        architecture_fingerprint=EXCLUDED.architecture_fingerprint,
        evidence=EXCLUDED.evidence,next_index=EXCLUDED.next_index,
        completed_at=now(),updated_at=now()
       RETURNING mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at`,
      [req.user.id, blogId, missionId, architectureFingerprint, JSON.stringify(evidence), nextIndex]
    );
    return res.json({ progress: saved.rows[0] });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-progress]', error?.code || 'progress_failed');
    return res.status(503).json({ error: 'guided_capture_progress_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/:captureId/content', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const id = String(req.params.captureId || '');
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ error: 'guided_capture_id_invalid' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  try {
    const found = await pool.query(
      `SELECT c.object_key,c.mime_type,c.byte_size
       FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.status='ready' LIMIT 1`,
      [id, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'guided_capture_not_found' });
    const object = await getPrivateEditorialCaptureObject({ config, objectKey: found.rows[0].object_key });
    if (!object || object.body.length !== Number(found.rows[0].byte_size)) return res.status(503).json({ error: 'guided_capture_object_unavailable' });
    res.type('image/webp');
    res.setHeader('Content-Length', String(object.body.length));
    return res.send(object.body);
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-content]', error?.code || 'content_failed');
    return res.status(503).json({ error: 'guided_capture_content_failed' });
  }
});

editorialMediaRouter.delete('/guided-captures/:captureId', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const id = String(req.params.captureId || '');
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ error: 'guided_capture_id_invalid' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  let objectKey;
  let blogId;
  let objectDeleted = false;
  try {
    const found = await pool.query(
      `SELECT c.object_key,c.blog_id FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.status='ready' LIMIT 1`,
      [id, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'guided_capture_not_found' });
    objectKey = found.rows[0].object_key;
    blogId = found.rows[0].blog_id;
    await pool.query(`UPDATE guided_layout_captures SET status='deleting' WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
    await deleteEditorialMediaObject({ config, objectKey });
    objectDeleted = true;
    await pool.query('DELETE FROM guided_layout_captures WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    // Restart this blog's guided review so a deleted screenshot cannot leave
    // a mission marked complete without its evidence.
    await pool.query('DELETE FROM guided_layout_mission_progress WHERE user_id=$1 AND blog_id=$2', [req.user.id, blogId]);
    return res.json({ ok: true, deletedCaptureId: id, missionProgressReset: true });
  } catch (error) {
    if (!objectDeleted && id) {
      try {
        await pool.query(`UPDATE guided_layout_captures SET status='ready' WHERE id=$1 AND user_id=$2 AND status='deleting'`, [id, req.user.id]);
      } catch {}
    }
    console.error('[guided-capture-delete]', error?.code || 'delete_failed');
    return res.status(503).json({ error: objectDeleted ? 'guided_capture_delete_progress_reset_failed' : 'guided_capture_delete_failed' });
  }
});

editorialMediaRouter.delete('/assets/:assetId', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const assetId = String(req.params.assetId || '');
  if (!/^[1-9]\d*$/.test(assetId)) return res.status(400).json({ error: 'editorial_media_asset_id_invalid' });
  let asset;
  let remoteObjectDeleted = false;
  try {
    const found = await pool.query(
      `SELECT a.id,a.object_key,a.blog_id,a.status
       FROM editorial_media_assets a
       JOIN editorial_selected_blogs s ON s.blog_id=a.blog_id AND s.user_id=a.user_id
       WHERE a.id=$1 AND a.user_id=$2 LIMIT 1`,
      [assetId, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'editorial_media_asset_not_found_or_blog_not_selected' });
    asset = found.rows[0];
    if (asset.status === 'deleting') return res.status(409).json({ error: 'editorial_media_asset_deleting' });
    const marked = await pool.query(
      `UPDATE editorial_media_assets SET status='deleting',updated_at=now()
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND status='ready'`,
      [assetId, req.user.id, asset.blog_id]
    );
    if (!marked.rowCount) return res.status(409).json({ error: 'editorial_media_asset_state_changed' });
    await deleteEditorialMediaObject({ config: getEditorialMediaStorageConfig(), objectKey: asset.object_key });
    remoteObjectDeleted = true;
    await pool.query('DELETE FROM editorial_media_assets WHERE id=$1 AND user_id=$2 AND blog_id=$3', [assetId, req.user.id, asset.blog_id]);
    return res.json({ ok: true, deletedAssetId: assetId });
  } catch (error) {
    // Restore "ready" only while the remote object is known to still exist.
    // If R2 deletion succeeded but the DB delete failed, keep "deleting" for reconciliation.
    if (asset && !remoteObjectDeleted) {
      try {
        await pool.query(
          `UPDATE editorial_media_assets SET status='ready',updated_at=now()
           WHERE id=$1 AND user_id=$2 AND status='deleting'`,
          [assetId, req.user.id]
        );
      } catch {}
    }
    console.error('[editorial-media-delete]', error?.code || error?.message || 'delete_failed');
    return res.status(503).json({ error: remoteObjectDeleted ? 'editorial_media_delete_db_reconciliation_required' : 'editorial_media_delete_failed' });
  }
});

editorialMediaRouter.post('/upload', currentUser, requireCsrf, parseMediaUpload, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const userId = String(req.user.id);
  const slot = String(req.body?.slot || '');
  const blogId = String(req.body?.blogId || '');
  const draftId = req.body?.draftId ? String(req.body.draftId) : null;
  const altText = typeof req.body?.altText === 'string' ? req.body.altText.trim() : '';
  const slotConfirmed = slot === 'inline' && req.body?.slotConfirmed === 'true';
  if (!['hero', 'inline'].includes(slot)) return res.status(400).json({ error: 'editorial_media_slot_invalid' });
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  if (!draftId || !/^[1-9]\d*$/.test(draftId)) return res.status(400).json({ error: 'editorial_media_draft_required' });
  if (!altText || altText.length > 500) return res.status(400).json({ error: 'editorial_media_alt_required' });
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'editorial_media_file_required' });
  if (req.file.size > MAX_BYTES) return res.status(413).json({ error: 'editorial_media_file_too_large' });

  let image;
  try {
    image = await validateImageBytes(req.file.buffer);
  } catch (error) {
    const code = String(error?.message || '');
    if (code === 'editorial_image_decoder_unavailable') return res.status(503).json({ error: 'image_decoder_not_installed' });
    if (code.startsWith('editorial_image_')) return res.status(422).json({ error: code });
    console.error('[editorial-media-decode]', error?.message || 'decode_failed');
    return res.status(422).json({ error: 'editorial_image_decode_failed' });
  }

  const config = getEditorialMediaStorageConfig();
  if (!config) return res.status(503).json({ error: 'editorial_media_storage_not_configured' });

  let objectKey;
  let stored = false;
  try {
    const selected = await pool.query(
      `SELECT b.id
       FROM editorial_selected_blogs s
       JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
       WHERE s.user_id=$1 AND s.blog_id=$2
       LIMIT 1`,
      [userId, blogId]
    );
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_media_blog_not_selected' });

    if (draftId) {
      const draft = await pool.query(
        `SELECT id FROM editorial_drafts
         WHERE id=$1 AND user_id=$2 AND blog_id=$3 LIMIT 1`,
        [draftId, userId, blogId]
      );
      if (!draft.rowCount) return res.status(404).json({ error: 'editorial_media_draft_not_found' });
    }

    const extension = image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType === 'image/png' ? 'png' : 'webp';
    const assetId = randomUUID();
    objectKey = 'users/' + userId + '/blogs/' + blogId + '/' + assetId + '.' + extension;
    const storageResult = await putEditorialMediaObject({
      config, objectKey, contentType: image.mimeType, body: image.buffer
    });
    stored = true;
    const digest = createHash('sha256').update(image.buffer).digest('hex');
    const inserted = await pool.query(
      `INSERT INTO editorial_media_assets
        (user_id, blog_id, draft_id, slot, object_key, public_url, mime_type,
         byte_size, width, height, alt_text, sha256, slot_confirmed, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ready')
       RETURNING id, slot, public_url, mime_type, byte_size, width, height, alt_text, slot_confirmed, created_at`,
      [userId, blogId, draftId, slot, objectKey, storageResult.publicUrl, image.mimeType,
       image.byteSize, image.width, image.height, altText, digest, slotConfirmed]
    );
    return res.status(201).json({ asset: inserted.rows[0] });
  } catch (error) {
    if (stored && objectKey) {
      try { await deleteEditorialMediaObject({ config, objectKey }); }
      catch { console.error('[editorial-media-cleanup] object_cleanup_failed'); }
    }
    if (error?.code === '42P01') return res.status(503).json({ error: 'editorial_media_schema_pending' });
    if (error?.code === '23503') return res.status(409).json({ error: 'editorial_media_owner_mismatch' });
    console.error('[editorial-media-upload]', error?.code || error?.message || 'upload_failed');
    return res.status(503).json({ error: 'editorial_media_upload_failed' });
  }
});

  const result = await pool.query(
    `SELECT b.id FROM editorial_selected_blogs s
     JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
     WHERE s.user_id=$1 AND s.blog_id=$2 LIMIT 1`,
    [userId, blogId]
  );
  return result.rowCount > 0;
}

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
      `SELECT
         EXISTS (SELECT 1 FROM information_schema.tables
                 WHERE table_schema=current_schema() AND table_name='editorial_media_assets') AS table_ready,
         EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema=current_schema() AND table_name='editorial_media_assets'
                   AND column_name='slot_confirmed') AS slot_confirmation_ready`
    );
    const mediaSchemaReady = migration.rows[0]?.table_ready === true &&
      migration.rows[0]?.slot_confirmation_ready === true;
    const storageConfigured = Boolean(getEditorialMediaStorageConfig());
    const imageDecoder = Boolean(await decoder());
    const checks = {
      authenticated: true,
      mediaSchema: mediaSchemaReady,
      r2Configuration: storageConfigured,
      imageDecoder,
      uploadEndpoint: true,
      durablePublicUrl: storageConfigured
    };
    const blockers = [
      ...(migration.rows[0]?.table_ready ? [] : ['migration_024_not_applied']),
      ...(migration.rows[0]?.slot_confirmation_ready ? [] : ['migration_029_not_applied']),
      ...(checks.r2Configuration ? [] : ['r2_not_configured']),
      ...(checks.imageDecoder ? [] : ['image_decoder_not_installed'])
    ];
    const ready = Object.values(checks).every(Boolean);
    return res.json({ ready, checks, blockers });
  } catch (error) {
    console.error('[editorial-media-readiness]', error?.code || 'readiness_check_failed');
    return res.status(503).json({ error: 'media_readiness_unavailable' });
  }
});


editorialMediaRouter.get('/guided-captures/readiness', currentUser, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  try {
    const schema = await pool.query(
      `SELECT
        to_regclass(current_schema() || '.guided_layout_captures') IS NOT NULL AS captures_ready,
        to_regclass(current_schema() || '.guided_layout_mission_progress') IS NOT NULL AS progress_ready`
    );
    const checks = {
      capturesSchema: schema.rows[0]?.captures_ready === true,
      progressSchema: schema.rows[0]?.progress_ready === true,
      privateObjectStorage: Boolean(getEditorialPrivateCaptureStorageConfig())
    };
    return res.json({
      ready: Object.values(checks).every(Boolean),
      mode: Object.values(checks).every(Boolean) ? 'central_private' : 'local_only',
      checks,
      blockers: [
        ...(!checks.capturesSchema || !checks.progressSchema ? ['migration_038_not_applied'] : []),
        ...(!checks.privateObjectStorage ? ['private_object_storage_not_configured'] : [])
      ],
      limits: { maxFileBytes: CAPTURE_MAX_BYTES, maxCapturesPerBlog: CAPTURE_MAX_PER_BLOG, maxBytesPerBlog: CAPTURE_MAX_BLOG_BYTES, maxBytesPerUser: CAPTURE_MAX_USER_BYTES }
    });
  } catch (error) {
    console.error('[guided-capture-readiness]', error?.code || 'readiness_failed');
    return res.status(503).json({ error: 'guided_capture_readiness_unavailable' });
  }
});

editorialMediaRouter.get('/guided-captures', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.query.blogId || '');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const [captures, progress] = await Promise.all([
      pool.query(
        `SELECT id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,created_at
         FROM guided_layout_captures
         WHERE user_id=$1 AND blog_id=$2 AND status='ready'
         ORDER BY created_at ASC,capture_order ASC`,
        [req.user.id, blogId]
      ),
      pool.query(
        `SELECT mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at
         FROM guided_layout_mission_progress
         WHERE user_id=$1 AND blog_id=$2
         ORDER BY updated_at ASC`,
        [req.user.id, blogId]
      )
    ]);
    return res.json({ mode: 'central_private', captures: captures.rows, progress: progress.rows });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-list]', error?.code || 'list_failed');
    return res.status(503).json({ error: 'guided_capture_list_failed' });
  }
});

editorialMediaRouter.post('/guided-captures', currentUser, requireCsrf, parseMediaUpload, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const missionId = String(req.body?.missionId || '');
  const missionTitle = String(req.body?.missionTitle || '').trim();
  const order = Number(req.body?.order);
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence || '{}');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) || !missionTitle || missionTitle.length > 180) return res.status(400).json({ error: 'guided_capture_mission_invalid' });
  if (!Number.isInteger(order) || order < 1 || order > 6) return res.status(400).json({ error: 'guided_capture_order_invalid' });
  if (!/^[a-f0-9]{64}$/.test(architectureFingerprint) || !evidence) return res.status(400).json({ error: 'guided_capture_evidence_invalid' });
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'editorial_media_file_required' });
  if (req.file.size > CAPTURE_MAX_BYTES) return res.status(413).json({ error: 'guided_capture_file_too_large', maxBytes: CAPTURE_MAX_BYTES });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });

  let image;
  try { image = await validateImageBytes(req.file.buffer); }
  catch (error) {
    const code = String(error?.message || '');
    if (code === 'editorial_image_decoder_unavailable') return res.status(503).json({ error: 'image_decoder_not_installed' });
    if (code.startsWith('editorial_image_')) return res.status(422).json({ error: code });
    return res.status(422).json({ error: 'guided_capture_image_invalid' });
  }
  if (image.mimeType !== 'image/webp' || image.byteSize > CAPTURE_MAX_BYTES ||
      image.width < 800 || image.height < 450 || image.width > 1920 || image.height > 1920) {
    return res.status(422).json({ error: 'guided_capture_image_constraints_invalid' });
  }

  const digest = createHash('sha256').update(image.buffer).digest('hex');
  const id = randomUUID();
  const objectKey = 'users/' + req.user.id + '/blogs/' + blogId + '/layout-captures/' + id + '.webp';
  let stored = false;
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const quota = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE status='ready')::int AS total_count,
              COALESCE(SUM(byte_size) FILTER (WHERE status='ready'),0)::bigint AS total_bytes,
              COUNT(*) FILTER (WHERE status='ready' AND blog_id=$2)::int AS blog_count,
              COALESCE(SUM(byte_size) FILTER (WHERE status='ready' AND blog_id=$2),0)::bigint AS blog_bytes
       FROM guided_layout_captures WHERE user_id=$1`,
      [req.user.id, blogId]
    );
    const q = quota.rows[0];
    if (Number(q.blog_count) >= CAPTURE_MAX_PER_BLOG || Number(q.blog_bytes) + image.byteSize > CAPTURE_MAX_BLOG_BYTES ||
        Number(q.total_bytes) + image.byteSize > CAPTURE_MAX_USER_BYTES) {
      return res.status(413).json({ error: 'guided_capture_storage_quota_reached' });
    }
    const missionCount = await pool.query(
      `SELECT COUNT(*)::int AS count FROM guided_layout_captures
       WHERE user_id=$1 AND blog_id=$2 AND mission_id=$3 AND status='ready'`,
      [req.user.id, blogId, missionId]
    );
    if (Number(missionCount.rows[0]?.count || 0) >= 6) return res.status(409).json({ error: 'guided_capture_mission_limit_reached' });
    await putPrivateEditorialCaptureObject({ config, objectKey, contentType: 'image/webp', body: image.buffer });
    stored = true;
    const inserted = await pool.query(
      `INSERT INTO guided_layout_captures
       (id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,mime_type,byte_size,width,height,sha256,architecture_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'image/webp',$8,$9,$10,$11,$12)
       RETURNING id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,created_at`,
      [id, req.user.id, blogId, missionId, missionTitle, order, objectKey, image.byteSize, image.width, image.height, digest, architectureFingerprint]
    );
    return res.status(201).json({ capture: inserted.rows[0] });
  } catch (error) {
    if (stored) {
      try { await deleteEditorialMediaObject({ config, objectKey }); }
      catch { console.error('[guided-capture-cleanup] orphan_object_cleanup_failed'); }
    }
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    if (error?.code === '23505' && error?.constraint === 'guided_layout_captures_no_duplicate_hash') {
      return res.status(409).json({ error: 'guided_capture_duplicate' });
    }
    if (error?.code === '23505' && error?.constraint === 'guided_layout_captures_mission_order_unique') {
      return res.status(409).json({ error: 'guided_capture_order_conflict' });
    }
    if (error?.code === '23505') return res.status(409).json({ error: 'guided_capture_conflict' });
    console.error('[guided-capture-upload]', error?.code || 'upload_failed');
    return res.status(503).json({ error: 'guided_capture_upload_failed' });
  }
});

editorialMediaRouter.put('/guided-captures/progress', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const missionId = String(req.body?.missionId || '');
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence);
  const nextIndex = Number(req.body?.nextIndex);
  if (!/^[1-9]\d*$/.test(blogId) || !/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) ||
      !/^[a-f0-9]{64}$/.test(architectureFingerprint) || !evidence || !Object.keys(evidence).length ||
      !Number.isInteger(nextIndex) || nextIndex < 1 || nextIndex > 30) {
    return res.status(400).json({ error: 'guided_capture_progress_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const evidenceCapture = await pool.query(
      `SELECT 1 FROM guided_layout_captures
       WHERE user_id=$1 AND blog_id=$2 AND mission_id=$3
         AND architecture_fingerprint=$4 AND status='ready'
       LIMIT 1`,
      [req.user.id, blogId, missionId, architectureFingerprint]
    );
    if (!evidenceCapture.rowCount) {
      return res.status(409).json({ error: 'guided_capture_progress_requires_capture' });
    }
    const saved = await pool.query(
      `INSERT INTO guided_layout_mission_progress
       (user_id,blog_id,mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,now(),now())
       ON CONFLICT(user_id,blog_id,mission_id) DO UPDATE SET
        architecture_fingerprint=EXCLUDED.architecture_fingerprint,
        evidence=EXCLUDED.evidence,next_index=EXCLUDED.next_index,
        completed_at=now(),updated_at=now()
       RETURNING mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at`,
      [req.user.id, blogId, missionId, architectureFingerprint, JSON.stringify(evidence), nextIndex]
    );
    return res.json({ progress: saved.rows[0] });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-progress]', error?.code || 'progress_failed');
    return res.status(503).json({ error: 'guided_capture_progress_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/:captureId/content', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const id = String(req.params.captureId || '');
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ error: 'guided_capture_id_invalid' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  try {
    const found = await pool.query(
      `SELECT c.object_key,c.mime_type,c.byte_size
       FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.status='ready' LIMIT 1`,
      [id, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'guided_capture_not_found' });
    const object = await getPrivateEditorialCaptureObject({ config, objectKey: found.rows[0].object_key });
    if (!object || object.body.length !== Number(found.rows[0].byte_size)) return res.status(503).json({ error: 'guided_capture_object_unavailable' });
    res.type('image/webp');
    res.setHeader('Content-Length', String(object.body.length));
    return res.send(object.body);
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-content]', error?.code || 'content_failed');
    return res.status(503).json({ error: 'guided_capture_content_failed' });
  }
});

editorialMediaRouter.delete('/guided-captures/:captureId', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const id = String(req.params.captureId || '');
  if (!UUID_PATTERN.test(id)) return res.status(400).json({ error: 'guided_capture_id_invalid' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  let objectKey;
  let blogId;
  let objectDeleted = false;
  try {
    const found = await pool.query(
      `SELECT c.object_key,c.blog_id FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.status='ready' LIMIT 1`,
      [id, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'guided_capture_not_found' });
    objectKey = found.rows[0].object_key;
    blogId = found.rows[0].blog_id;
    await pool.query(`UPDATE guided_layout_captures SET status='deleting' WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
    await deleteEditorialMediaObject({ config, objectKey });
    objectDeleted = true;
    await pool.query('DELETE FROM guided_layout_captures WHERE id=$1 AND user_id=$2', [id, req.user.id]);
    // Restart this blog's guided review so a deleted screenshot cannot leave
    // a mission marked complete without its evidence.
    await pool.query('DELETE FROM guided_layout_mission_progress WHERE user_id=$1 AND blog_id=$2', [req.user.id, blogId]);
    return res.json({ ok: true, deletedCaptureId: id, missionProgressReset: true });
  } catch (error) {
    if (!objectDeleted && id) {
      try {
        await pool.query(`UPDATE guided_layout_captures SET status='ready' WHERE id=$1 AND user_id=$2 AND status='deleting'`, [id, req.user.id]);
      } catch {}
    }
    console.error('[guided-capture-delete]', error?.code || 'delete_failed');
    return res.status(503).json({ error: objectDeleted ? 'guided_capture_delete_progress_reset_failed' : 'guided_capture_delete_failed' });
  }
});

editorialMediaRouter.delete('/assets/:assetId', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const assetId = String(req.params.assetId || '');
  if (!/^[1-9]\d*$/.test(assetId)) return res.status(400).json({ error: 'editorial_media_asset_id_invalid' });
  let asset;
  let remoteObjectDeleted = false;
  try {
    const found = await pool.query(
      `SELECT a.id,a.object_key,a.blog_id,a.status
       FROM editorial_media_assets a
       JOIN editorial_selected_blogs s ON s.blog_id=a.blog_id AND s.user_id=a.user_id
       WHERE a.id=$1 AND a.user_id=$2 LIMIT 1`,
      [assetId, req.user.id]
    );
    if (!found.rowCount) return res.status(404).json({ error: 'editorial_media_asset_not_found_or_blog_not_selected' });
    asset = found.rows[0];
    if (asset.status === 'deleting') return res.status(409).json({ error: 'editorial_media_asset_deleting' });
    const marked = await pool.query(
      `UPDATE editorial_media_assets SET status='deleting',updated_at=now()
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND status='ready'`,
      [assetId, req.user.id, asset.blog_id]
    );
    if (!marked.rowCount) return res.status(409).json({ error: 'editorial_media_asset_state_changed' });
    await deleteEditorialMediaObject({ config: getEditorialMediaStorageConfig(), objectKey: asset.object_key });
    remoteObjectDeleted = true;
    await pool.query('DELETE FROM editorial_media_assets WHERE id=$1 AND user_id=$2 AND blog_id=$3', [assetId, req.user.id, asset.blog_id]);
    return res.json({ ok: true, deletedAssetId: assetId });
  } catch (error) {
    // Restore "ready" only while the remote object is known to still exist.
    // If R2 deletion succeeded but the DB delete failed, keep "deleting" for reconciliation.
    if (asset && !remoteObjectDeleted) {
      try {
        await pool.query(
          `UPDATE editorial_media_assets SET status='ready',updated_at=now()
           WHERE id=$1 AND user_id=$2 AND status='deleting'`,
          [assetId, req.user.id]
        );
      } catch {}
    }
    console.error('[editorial-media-delete]', error?.code || error?.message || 'delete_failed');
    return res.status(503).json({ error: remoteObjectDeleted ? 'editorial_media_delete_db_reconciliation_required' : 'editorial_media_delete_failed' });
  }
});

editorialMediaRouter.post('/upload', currentUser, requireCsrf, parseMediaUpload, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const userId = String(req.user.id);
  const slot = String(req.body?.slot || '');
  const blogId = String(req.body?.blogId || '');
  const draftId = req.body?.draftId ? String(req.body.draftId) : null;
  const altText = typeof req.body?.altText === 'string' ? req.body.altText.trim() : '';
  const slotConfirmed = slot === 'inline' && req.body?.slotConfirmed === 'true';
  if (!['hero', 'inline'].includes(slot)) return res.status(400).json({ error: 'editorial_media_slot_invalid' });
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  if (!draftId || !/^[1-9]\d*$/.test(draftId)) return res.status(400).json({ error: 'editorial_media_draft_required' });
  if (!altText || altText.length > 500) return res.status(400).json({ error: 'editorial_media_alt_required' });
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'editorial_media_file_required' });
  if (req.file.size > MAX_BYTES) return res.status(413).json({ error: 'editorial_media_file_too_large' });

  let image;
  try {
    image = await validateImageBytes(req.file.buffer);
  } catch (error) {
    const code = String(error?.message || '');
    if (code === 'editorial_image_decoder_unavailable') return res.status(503).json({ error: 'image_decoder_not_installed' });
    if (code.startsWith('editorial_image_')) return res.status(422).json({ error: code });
    console.error('[editorial-media-decode]', error?.message || 'decode_failed');
    return res.status(422).json({ error: 'editorial_image_decode_failed' });
  }

  const config = getEditorialMediaStorageConfig();
  if (!config) return res.status(503).json({ error: 'editorial_media_storage_not_configured' });

  let objectKey;
  let stored = false;
  try {
    const selected = await pool.query(
      `SELECT b.id
       FROM editorial_selected_blogs s
       JOIN blogs b ON b.id=s.blog_id AND b.user_id=s.user_id
       WHERE s.user_id=$1 AND s.blog_id=$2
       LIMIT 1`,
      [userId, blogId]
    );
    if (!selected.rowCount) return res.status(409).json({ error: 'editorial_media_blog_not_selected' });

    if (draftId) {
      const draft = await pool.query(
        `SELECT id FROM editorial_drafts
         WHERE id=$1 AND user_id=$2 AND blog_id=$3 LIMIT 1`,
        [draftId, userId, blogId]
      );
      if (!draft.rowCount) return res.status(404).json({ error: 'editorial_media_draft_not_found' });
    }

    const extension = image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType === 'image/png' ? 'png' : 'webp';
    const assetId = randomUUID();
    objectKey = 'users/' + userId + '/blogs/' + blogId + '/' + assetId + '.' + extension;
    const storageResult = await putEditorialMediaObject({
      config, objectKey, contentType: image.mimeType, body: image.buffer
    });
    stored = true;
    const digest = createHash('sha256').update(image.buffer).digest('hex');
    const inserted = await pool.query(
      `INSERT INTO editorial_media_assets
        (user_id, blog_id, draft_id, slot, object_key, public_url, mime_type,
         byte_size, width, height, alt_text, sha256, slot_confirmed, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ready')
       RETURNING id, slot, public_url, mime_type, byte_size, width, height, alt_text, slot_confirmed, created_at`,
      [userId, blogId, draftId, slot, objectKey, storageResult.publicUrl, image.mimeType,
       image.byteSize, image.width, image.height, altText, digest, slotConfirmed]
    );
    return res.status(201).json({ asset: inserted.rows[0] });
  } catch (error) {
    if (stored && objectKey) {
      try { await deleteEditorialMediaObject({ config, objectKey }); }
      catch { console.error('[editorial-media-cleanup] object_cleanup_failed'); }
    }
    if (error?.code === '42P01') return res.status(503).json({ error: 'editorial_media_schema_pending' });
    if (error?.code === '23503') return res.status(409).json({ error: 'editorial_media_owner_mismatch' });
    console.error('[editorial-media-upload]', error?.code || error?.message || 'upload_failed');
    return res.status(503).json({ error: 'editorial_media_upload_failed' });
  }
});
