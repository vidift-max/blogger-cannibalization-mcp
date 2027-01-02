import express from 'express';
import multer from 'multer';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { registerGuidedCaptureDeleteRoute } from './guided-capture-delete-route.js';
import { sanitizeLayoutObservation } from './layout-companion-observation.js';
import { validateLayoutMissionCaptures } from './layout-camera-vision.js';
import { isLayoutCameraVisionConfigured } from './layout-camera-vision.js';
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

const MAX_MULTIPART_FIELDS = 7;
const MAX_MULTIPART_FIELD_BYTES = 64 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  // Guided capture sends seven scalar fields alongside its single image file.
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
  const encoded = await image.webp({ quality: 86, effort: 4, alphaQuality: 90 }).toBuffer({ resolveWithObject: true });
  if (!encoded.data?.length || encoded.data.length > MAX_BYTES) {
    throw new Error('editorial_image_encoded_size_invalid');
  }
  return {
    mimeType: 'image/webp',
    width: encoded.info.width,
    height: encoded.info.height,
    buffer: encoded.data,
    byteSize: encoded.data.length
  };
}

const CAPTURE_MAX_BYTES = 5 * 1024 * 1024;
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
      `SELECT upload_id,blog_id,object_key
       FROM guided_layout_capture_reservations
       WHERE user_id=$1 AND created_at < now() - interval '24 hours'
       ORDER BY created_at
       LIMIT 20
       FOR UPDATE SKIP LOCKED`,
      [userId]
    );
    for (const row of stale.rows) {
      const expectedKey = 'users/' + userId + '/blogs/' + row.blog_id + '/layout-captures/' + row.upload_id + '.webp';
      if (row.object_key !== expectedKey) throw new Error('guided_capture_reservation_key_scope_invalid');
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

async function authenticateGuidedCaptureToken(req, res, next) {
  const authorization = String(req.headers.authorization || '');
  const match = authorization.match(/^Bearer ([A-Za-z0-9_-]{40,64})$/);
  if (!match) return res.status(401).json({ error: 'guided_capture_companion_token_required' });
  try {
    const grant = await pool.query(
      `SELECT grant_row.user_id,grant_row.blog_id,grant_row.capture_run_id,
              grant_row.architecture_fingerprint,grant_row.mission_payload,
              COALESCE(control.state,'running') AS control_state
       FROM guided_layout_capture_companion_tokens grant_row
       LEFT JOIN guided_layout_capture_companion_controls control
         ON control.user_id=grant_row.user_id AND control.blog_id=grant_row.blog_id
        AND control.capture_run_id=grant_row.capture_run_id
       WHERE grant_row.token_hash=$1 AND grant_row.revoked_at IS NULL AND grant_row.expires_at>now()
       LIMIT 1`,
      [hashSession(match[1])]
    );
    if (!grant.rowCount) return res.status(401).json({ error: 'guided_capture_companion_token_invalid_or_expired' });
    const readOnlyBootstrap = req.path === '/guided-captures/companion-control' ||
      req.path === '/guided-captures/companion-missions';
    if (!readOnlyBootstrap && grant.rows[0].control_state === 'paused') {
      return res.status(423).json({ error: 'guided_capture_companion_paused' });
    }
    if (req.path !== '/guided-captures/companion-control' && grant.rows[0].control_state === 'stopped') {
      return res.status(403).json({ error: 'guided_capture_companion_stopped' });
    }
    req.user = { id: grant.rows[0].user_id };
    req.captureCompanionGrant = grant.rows[0];
    return next();
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_companion_migration_pending' });
    console.error('[guided-capture-companion-auth]', error?.code || 'token_lookup_failed');
    return res.status(503).json({ error: 'guided_capture_companion_auth_unavailable' });
  }
}

async function authenticateGuidedCaptureUpload(req, res, next) {
  const authorization = String(req.headers.authorization || '');
  if (!/^Bearer [A-Za-z0-9_-]{40,64}$/.test(authorization)) {
    return currentUser(req, res, () => requireCsrf(req, res, next));
  }
  return authenticateGuidedCaptureToken(req, res, next);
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
        to_regclass(current_schema() || '.guided_layout_capture_reservations') IS NOT NULL AS reservations_ready,
        to_regclass(current_schema() || '.guided_layout_capture_runs') IS NOT NULL AS runs_ready,
        to_regclass(current_schema() || '.guided_layout_capture_run_progress') IS NOT NULL AS run_progress_ready,
        to_regclass(current_schema() || '.guided_layout_capture_companion_tokens') IS NOT NULL AS companion_tokens_ready,
        to_regclass(current_schema() || '.guided_layout_capture_mission_validations') IS NOT NULL AS mission_validations_ready,
        to_regclass(current_schema() || '.guided_layout_capture_companion_controls') IS NOT NULL AS companion_controls_ready,
        (SELECT COUNT(*) = 2 FROM information_schema.columns
         WHERE table_schema=current_schema()
           AND table_name IN ('guided_layout_captures','guided_layout_capture_reservations')
           AND column_name='capture_run_id') AS capture_run_columns_ready,
        EXISTS (SELECT 1 FROM information_schema.columns
         WHERE table_schema=current_schema() AND table_name='guided_layout_capture_runs'
           AND column_name='source_capture_run_id') AS source_run_column_ready,
        EXISTS (SELECT 1 FROM pg_constraint c
         JOIN pg_class t ON t.oid=c.conrelid
         JOIN pg_namespace n ON n.oid=t.relnamespace
         WHERE n.nspname=current_schema() AND t.relname='guided_layout_capture_run_progress'
           AND c.conname='guided_layout_capture_run_progress_next_index_check'
           AND pg_get_constraintdef(c.oid) LIKE '%next_index >= 0%') AS mission_count_uncapped,
        (SELECT COUNT(*) = 2 FROM pg_constraint c
         JOIN pg_class t ON t.oid=c.conrelid
         JOIN pg_namespace n ON n.oid=t.relnamespace
         WHERE n.nspname=current_schema()
           AND t.relname IN ('guided_layout_captures','guided_layout_capture_reservations')
           AND c.contype='c'
           AND pg_get_constraintdef(c.oid) LIKE '%capture_order > 0%') AS capture_order_uncapped`
    );
    const checks = {
      capturesSchema: schema.rows[0]?.captures_ready === true,
      progressSchema: schema.rows[0]?.progress_ready === true,
      reservationSchema: schema.rows[0]?.reservations_ready === true,
      captureRunsSchema: schema.rows[0]?.runs_ready === true,
      runProgressSchema: schema.rows[0]?.run_progress_ready === true,
      companionUploadTokensSchema: schema.rows[0]?.companion_tokens_ready === true,
      missionValidationsSchema: schema.rows[0]?.mission_validations_ready === true,
      companionControlsSchema: schema.rows[0]?.companion_controls_ready === true,
      captureRunColumns: schema.rows[0]?.capture_run_columns_ready === true,
      sourceRunColumn: schema.rows[0]?.source_run_column_ready === true,
      captureOrderUncapped: schema.rows[0]?.capture_order_uncapped === true,
      missionCountUncapped: schema.rows[0]?.mission_count_uncapped === true,
      privateObjectStorage: Boolean(getEditorialPrivateCaptureStorageConfig())
    };
    return res.json({
      ready: Object.values(checks).every(Boolean),
      mode: Object.values(checks).every(Boolean) ? 'central_private' : 'local_only',
      checks,
      blockers: [
        ...(!checks.capturesSchema || !checks.progressSchema ? ['migration_038_not_applied'] : []),
        ...(!checks.reservationSchema ? ['migration_039_not_applied'] : []),
        ...(!checks.captureRunsSchema || !checks.runProgressSchema || !checks.captureRunColumns || !checks.sourceRunColumn ? ['migration_041_not_applied'] : []),
        ...(!checks.captureOrderUncapped ? ['migration_042_not_applied'] : []),
        ...(!checks.missionCountUncapped ? ['migration_044_not_applied'] : []),
        ...(!checks.companionUploadTokensSchema ? ['migration_043_not_applied'] : []),
        ...(!checks.missionValidationsSchema ? ['migration_045_not_applied'] : []),
        ...(!checks.companionControlsSchema ? ['migration_046_not_applied'] : []),
        ...(!checks.privateObjectStorage ? ['private_object_storage_not_configured'] : [])
      ],
      limits: { maxFileBytes: CAPTURE_MAX_BYTES, maxBytesPerBlog: CAPTURE_MAX_BLOG_BYTES, maxBytesPerUser: CAPTURE_MAX_USER_BYTES }
    });
  } catch (error) {
    console.error('[guided-capture-readiness]', error?.code || 'readiness_failed');
    return res.status(503).json({ error: 'guided_capture_readiness_unavailable' });
  }
});

editorialMediaRouter.post('/guided-captures/reconcile', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  try {
    const reconciled = await reconcileStaleCaptureReservations({ userId: req.user.id, config });
    return res.json({ ok: true, reconciled });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-reconcile]', error?.code || 'reconcile_failed');
    return res.status(503).json({ error: 'guided_capture_reconciliation_failed' });
  }
});

editorialMediaRouter.post('/guided-captures/runs', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const fingerprint = String(req.body?.architectureFingerprint || '');
  const sourceRunId = String(req.body?.sourceCaptureRunId || '');
  const resumeRunId = String(req.body?.resumeRunId || '');
  if (!/^[1-9]\d*$/.test(blogId) || !/^[a-f0-9]{64}$/.test(fingerprint) ||
      !UUID_PATTERN.test(sourceRunId) || (resumeRunId && !UUID_PATTERN.test(resumeRunId))) {
    return res.status(400).json({ error: 'guided_capture_run_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    let selectedRun;
    if (resumeRunId) {
      selectedRun = await pool.query(
        `SELECT id,blog_id,architecture_fingerprint,status,created_at,updated_at,completed_at
         FROM guided_layout_capture_runs
         WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND architecture_fingerprint=$4 AND source_capture_run_id=$5`,
        [resumeRunId, req.user.id, blogId, fingerprint, sourceRunId]
      );
    } else {
      await pool.query(
        `INSERT INTO guided_layout_capture_runs
         (id,user_id,blog_id,architecture_fingerprint,source_capture_run_id,status)
         VALUES ($1,$2,$3,$4,$5,'active') ON CONFLICT DO NOTHING`,
        [randomUUID(), req.user.id, blogId, fingerprint, sourceRunId]
      );
      selectedRun = await pool.query(
        `SELECT id,blog_id,architecture_fingerprint,status,created_at,updated_at,completed_at
         FROM guided_layout_capture_runs
         WHERE user_id=$1 AND blog_id=$2 AND source_capture_run_id=$3
           AND architecture_fingerprint=$4 LIMIT 1`,
        [req.user.id, blogId, sourceRunId, fingerprint]
      );
    }
    if (!selectedRun.rowCount) {
      return res.status(409).json({ error: 'guided_capture_run_active_elsewhere_requires_resume' });
    }
    return res.json({
      run: selectedRun.rows[0],
      alreadyCompleted: selectedRun.rows[0].status === 'completed'
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_run_schema_pending' });
    console.error('[guided-capture-run-start]', error?.code || 'run_start_failed');
    return res.status(503).json({ error: 'guided_capture_run_start_failed' });
  }
});

editorialMediaRouter.post('/guided-captures/runs/:runId/complete', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const runId = String(req.params.runId || '');
  if (!UUID_PATTERN.test(runId)) return res.status(400).json({ error: 'guided_capture_run_invalid' });
  try {
    const completed = await pool.query(
      `UPDATE guided_layout_capture_runs r SET status='completed',completed_at=now(),updated_at=now()
       WHERE r.id=$1 AND r.user_id=$2 AND r.status='active'
         AND EXISTS (SELECT 1 FROM guided_layout_captures c
           WHERE c.capture_run_id=r.id AND c.user_id=r.user_id AND c.blog_id=r.blog_id AND c.status='ready')
         AND NOT EXISTS (SELECT 1 FROM guided_layout_capture_reservations x
           WHERE x.capture_run_id=r.id AND x.user_id=r.user_id AND x.blog_id=r.blog_id)
         AND EXISTS (SELECT 1 FROM editorial_selected_blogs s
           WHERE s.user_id=r.user_id AND s.blog_id=r.blog_id)
       RETURNING r.id,r.blog_id,r.architecture_fingerprint,r.status,r.completed_at`,
      [runId, req.user.id]
    );
    if (!completed.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_completable' });
    return res.json({ run: completed.rows[0] });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_run_schema_pending' });
    console.error('[guided-capture-run-complete]', error?.code || 'run_complete_failed');
    return res.status(503).json({ error: 'guided_capture_run_complete_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/runs/active', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.query.blogId || '');
  const fingerprint = String(req.query.architectureFingerprint || '');
  const sourceRunId = String(req.query.sourceCaptureRunId || '');
  if (!/^[1-9]\d*$/.test(blogId) || !/^[a-f0-9]{64}$/.test(fingerprint) || !UUID_PATTERN.test(sourceRunId)) {
    return res.status(400).json({ error: 'guided_capture_run_lookup_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const active = await pool.query(
      `SELECT id,blog_id,architecture_fingerprint,status,created_at,updated_at
       FROM guided_layout_capture_runs
       WHERE user_id=$1 AND blog_id=$2 AND architecture_fingerprint=$3
         AND source_capture_run_id=$4 AND status='active'
       ORDER BY created_at DESC LIMIT 1`,
      [req.user.id, blogId, fingerprint, sourceRunId]
    );
    return res.json({ run: active.rows[0] || null });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_run_schema_pending' });
    console.error('[guided-capture-run-active]', error?.code || 'active_run_lookup_failed');
    return res.status(503).json({ error: 'guided_capture_run_lookup_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/runs', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  const blogId = String(req.query.blogId || '');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const runs = await pool.query(
      `SELECT id,architecture_fingerprint,status,created_at,updated_at,completed_at
       FROM guided_layout_capture_runs WHERE user_id=$1 AND blog_id=$2
       ORDER BY created_at DESC LIMIT 30`,
      [req.user.id, blogId]
    );
    return res.json({ runs: runs.rows });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_run_schema_pending' });
    console.error('[guided-capture-run-list]', error?.code || 'run_list_failed');
    return res.status(503).json({ error: 'guided_capture_run_list_failed' });
  }
});

editorialMediaRouter.get('/guided-captures', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.query.blogId || '');
  const runId = String(req.query.captureRunId || '');
  if (!/^[1-9]\d*$/.test(blogId) || !UUID_PATTERN.test(runId)) return res.status(400).json({ error: 'guided_capture_run_required' });
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const run = await pool.query(
      `SELECT id FROM guided_layout_capture_runs WHERE id=$1 AND user_id=$2 AND blog_id=$3`,
      [runId, req.user.id, blogId]
    );
    if (!run.rowCount) return res.status(404).json({ error: 'guided_capture_run_not_found' });
    const [captures, progress] = await Promise.all([
      pool.query(
        `SELECT id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,created_at,capture_run_id,status
         FROM guided_layout_captures WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3 AND status IN ('ready','deleting')
         ORDER BY created_at ASC,capture_order ASC`,
        [req.user.id, blogId, runId]
      ),
      pool.query(
        `SELECT mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at
         FROM guided_layout_capture_run_progress WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3
         ORDER BY updated_at ASC`,
        [req.user.id, blogId, runId]
      )
    ]);
    return res.json({ mode: 'central_private', captureRunId: runId, captures: captures.rows, progress: progress.rows });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_schema_pending' });
    console.error('[guided-capture-list]', error?.code || 'list_failed');
    return res.status(503).json({ error: 'guided_capture_list_failed' });
  }
});

editorialMediaRouter.post('/guided-captures/companion-code', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const captureRunId = String(req.body?.captureRunId || '');
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const incomingMissions = req.body?.missions;
  if (!/^[1-9]\d*$/.test(blogId) || !UUID_PATTERN.test(captureRunId) ||
      !/^[a-f0-9]{64}$/.test(architectureFingerprint) ||
      !Array.isArray(incomingMissions) || !incomingMissions.length) {
    return res.status(400).json({ error: 'guided_capture_companion_request_invalid' });
  }
  const seenMissionIds = new Set();
  const missions = [];
  for (const mission of incomingMissions) {
    const id = String(mission?.id || '');
    const title = String(mission?.title || '').trim();
    const instruction = String(mission?.instruction || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(id) || seenMissionIds.has(id) ||
        !title || title.length > 180 || !instruction || instruction.length > 6000) {
      return res.status(400).json({ error: 'guided_capture_companion_mission_invalid' });
    }
    seenMissionIds.add(id);
    missions.push({ id, title, instruction });
  }
  const missionPayload = JSON.stringify(missions);
  if (Buffer.byteLength(missionPayload, 'utf8') > 512 * 1024) {
    return res.status(413).json({ error: 'guided_capture_companion_missions_too_large' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) {
      return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    }
    await pool.query(
      `DELETE FROM guided_layout_capture_companion_tokens
       WHERE expires_at < now() OR revoked_at IS NOT NULL OR
         (handoff_expires_at < now() AND exchanged_at IS NULL)`
    );
    const handoffCode = randomBytes(32).toString('base64url');
    await pool.query(
      `UPDATE guided_layout_capture_companion_tokens SET revoked_at=now()
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3 AND revoked_at IS NULL`,
      [req.user.id, blogId, captureRunId]
    );
    const saved = await pool.query(
      `INSERT INTO guided_layout_capture_companion_tokens
       (handoff_code_hash,user_id,blog_id,capture_run_id,architecture_fingerprint,mission_payload,expires_at,handoff_expires_at)
       SELECT $1,$2,$3,r.id,$5,$6::jsonb,now()+interval '15 minutes',now()+interval '2 minutes'
       FROM guided_layout_capture_runs r
       WHERE r.id=$4 AND r.user_id=$2 AND r.blog_id=$3
         AND r.architecture_fingerprint=$5 AND r.status='active'
       RETURNING handoff_expires_at`,
      [hashSession(handoffCode), req.user.id, blogId, captureRunId, architectureFingerprint, missionPayload]
    );
    if (!saved.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_active' });
    return res.json({
      handoffCode,
      expiresAt: saved.rows[0].handoff_expires_at,
      scope: 'single-blog-single-run-one-time-exchange'
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_companion_migration_pending' });
    console.error('[guided-capture-companion-code]', error?.code || 'code_create_failed');
    return res.status(503).json({ error: 'guided_capture_companion_code_failed' });
  }
});

editorialMediaRouter.post('/guided-captures/companion-exchange', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const code = String(req.body?.code || '');
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(code)) {
    return res.status(400).json({ error: 'guided_capture_handoff_code_invalid' });
  }
  try {
    const token = randomBytes(32).toString('base64url');
    const exchanged = await pool.query(
      `UPDATE guided_layout_capture_companion_tokens grant_row
       SET token_hash=$1, exchanged_at=now()
       FROM guided_layout_capture_runs capture_run
       WHERE grant_row.handoff_code_hash=$2
         AND grant_row.exchanged_at IS NULL
         AND grant_row.handoff_expires_at>now()
         AND grant_row.revoked_at IS NULL
         AND grant_row.token_hash IS NULL
         AND grant_row.expires_at>now()
         AND capture_run.id=grant_row.capture_run_id
         AND capture_run.user_id=grant_row.user_id
         AND capture_run.blog_id=grant_row.blog_id
         AND capture_run.architecture_fingerprint=grant_row.architecture_fingerprint
         AND capture_run.status='active'
       RETURNING grant_row.blog_id,grant_row.capture_run_id,grant_row.architecture_fingerprint,grant_row.expires_at`,
      [hashSession(token), hashSession(code)]
    );
    if (!exchanged.rowCount) {
      return res.status(401).json({ error: 'guided_capture_handoff_code_invalid_expired_or_used' });
    }
    const grant = exchanged.rows[0];
    return res.json({
      token,
      blogId: String(grant.blog_id),
      captureRunId: grant.capture_run_id,
      architectureFingerprint: grant.architecture_fingerprint,
      expiresAt: grant.expires_at
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_companion_migration_pending' });
    console.error('[guided-capture-companion-exchange]', error?.code || 'exchange_failed');
    return res.status(503).json({ error: 'guided_capture_companion_exchange_failed' });
  }
});

editorialMediaRouter.post('/guided-captures/companion-observation', authenticateGuidedCaptureToken, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const grant = req.captureCompanionGrant;
  let client;
  try {
    const observation = sanitizeLayoutObservation(req.body);
    const active = await pool.query(
      `SELECT 1 FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3
         AND architecture_fingerprint=$4 AND status='active'
       LIMIT 1`,
      [grant.capture_run_id, grant.user_id, grant.blog_id, grant.architecture_fingerprint]
    );
    if (!active.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_active' });
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7319052026))',
      [String(grant.capture_run_id)]
    );
    const quota = await client.query(
      `SELECT count(*)::int AS total FROM guided_layout_capture_observations
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3`,
      [grant.user_id, grant.blog_id, grant.capture_run_id]
    );
    if (quota.rows[0]?.total >= 120) {
      await client.query('ROLLBACK');
      return res.status(429).json({ error: 'guided_capture_observation_run_limit_reached', maxObservations: 120 });
    }
    const saved = await client.query(
      `INSERT INTO guided_layout_capture_observations
       (user_id,blog_id,capture_run_id,architecture_fingerprint,observation)
       VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id,created_at`,
      [grant.user_id, grant.blog_id, grant.capture_run_id, grant.architecture_fingerprint, JSON.stringify(observation)]
    );
    await client.query('COMMIT');
    return res.status(201).json({
      accepted: true,
      observationId: saved.rows[0].id,
      createdAt: saved.rows[0].created_at,
      included: observation.counts.included,
      truncated: observation.counts.truncated
    });
  } catch (error) {
    if (client) { try { await client.query('ROLLBACK'); } catch {} }
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_observation_migration_pending' });
    if (error instanceof TypeError) return res.status(400).json({ error: 'guided_capture_observation_invalid', message: error.message });
    console.error('[guided-capture-companion-observation]', error?.code || 'observation_store_failed');
    return res.status(503).json({ error: 'guided_capture_observation_unavailable' });
  } finally {
    client?.release();
  }
});

editorialMediaRouter.get('/guided-captures/companion-missions', authenticateGuidedCaptureToken, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const grant = req.captureCompanionGrant;
  if (String(req.query?.blogId || '') !== String(grant.blog_id) ||
      String(req.query?.captureRunId || '') !== String(grant.capture_run_id) ||
      String(req.query?.architectureFingerprint || '') !== String(grant.architecture_fingerprint)) {
    return res.status(403).json({ error: 'guided_capture_companion_scope_mismatch' });
  }
  try {
    const active = await pool.query(
      `SELECT 1 FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3
         AND architecture_fingerprint=$4 AND status='active' LIMIT 1`,
      [grant.capture_run_id, grant.user_id, grant.blog_id, grant.architecture_fingerprint]
    );
    if (!active.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_active' });
    return res.json({ missions: Array.isArray(grant.mission_payload) ? grant.mission_payload : [] });
  } catch (error) {
    console.error('[guided-capture-companion-missions]', error?.code || 'mission_fetch_failed');
    return res.status(503).json({ error: 'guided_capture_companion_missions_unavailable' });
  }
});

editorialMediaRouter.post('/guided-captures/companion-control', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const runId = String(req.body?.captureRunId || '');
  const action = String(req.body?.action || '');
  if (!/^[1-9]\d*$/.test(blogId) || !UUID_PATTERN.test(runId) ||
      !['resume', 'pause', 'stop'].includes(action)) {
    return res.status(400).json({ error: 'guided_capture_control_request_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) {
      return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    }
    const active = await pool.query(
      `SELECT 1 FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND status='active' LIMIT 1`,
      [runId, req.user.id, blogId]
    );
    if (!active.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_active' });
    const state = action === 'stop' ? 'stopped' : action === 'pause' ? 'paused' : 'running';
    const saved = await pool.query(
      `INSERT INTO guided_layout_capture_companion_controls
       (user_id,blog_id,capture_run_id,state,revision,updated_at)
       VALUES ($1,$2,$3,$4,1,now())
       ON CONFLICT (user_id,blog_id,capture_run_id)
       DO UPDATE SET state=EXCLUDED.state,revision=guided_layout_capture_companion_controls.revision+1,updated_at=now()
       WHERE guided_layout_capture_companion_controls.state <> 'stopped'
       RETURNING state,revision,updated_at`,
      [req.user.id, blogId, runId, state]
    );
    if (!saved.rowCount) return res.status(409).json({ error: 'guided_capture_control_already_stopped' });
    // Keep the narrow token valid only for polling the terminal stop state; all other companion routes are blocked by the auth middleware.
    return res.json({ ok: true, ...saved.rows[0] });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_control_schema_pending' });
    console.error('[guided-capture-companion-control]', error?.code || 'control_failed');
    return res.status(503).json({ error: 'guided_capture_control_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/companion-control', authenticateGuidedCaptureToken, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const grant = req.captureCompanionGrant;
  try {
    const result = await pool.query(
      `SELECT state,revision,updated_at
       FROM guided_layout_capture_companion_controls
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3
       LIMIT 1`,
      [grant.user_id, grant.blog_id, grant.capture_run_id]
    );
    const control = result.rows[0] || { state: 'running', revision: 0, updated_at: null };
    return res.json({ state: control.state, revision: Number(control.revision), updatedAt: control.updated_at });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_control_schema_pending' });
    console.error('[guided-capture-companion-poll]', error?.code || 'poll_failed');
    return res.status(503).json({ error: 'guided_capture_control_unavailable' });
  }
});

editorialMediaRouter.post('/guided-captures/companion-validation', authenticateGuidedCaptureToken, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  if (!isLayoutCameraVisionConfigured()) {
    return res.status(503).json({ error: 'guided_capture_vision_not_enabled' });
  }
  const grant = req.captureCompanionGrant;
  const missionId = String(req.body?.missionId || '');
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(missionId)) {
    return res.status(400).json({ error: 'guided_capture_mission_invalid' });
  }
  const mission = (Array.isArray(grant.mission_payload) ? grant.mission_payload : [])
    .find(item => item?.id === missionId);
  if (!mission) return res.status(404).json({ error: 'guided_capture_mission_not_in_grant' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  try {
    const active = await pool.query(
      `SELECT 1 FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3
         AND architecture_fingerprint=$4 AND status='active' LIMIT 1`,
      [grant.capture_run_id, grant.user_id, grant.blog_id, grant.architecture_fingerprint]
    );
    if (!active.rowCount) return res.status(409).json({ error: 'guided_capture_run_not_active' });
    const cached = await pool.query(
      `SELECT result FROM guided_layout_capture_mission_validations
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3
         AND mission_id=$4 AND architecture_fingerprint=$5 LIMIT 1`,
      [grant.user_id, grant.blog_id, grant.capture_run_id, missionId, grant.architecture_fingerprint]
    );
    if (cached.rowCount) return res.json({ validation: cached.rows[0].result, cached: true });
    const saved = await pool.query(
      `SELECT id,object_key,mime_type,byte_size,width,height
       FROM guided_layout_captures
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3
         AND mission_id=$4 AND architecture_fingerprint=$5 AND status='ready'
       ORDER BY capture_order ASC,created_at ASC`,
      [grant.user_id, grant.blog_id, grant.capture_run_id, missionId, grant.architecture_fingerprint]
    );
    if (!saved.rowCount) return res.status(409).json({ error: 'guided_capture_mission_has_no_captures' });
    const captures = [];
    for (const row of saved.rows) {
      const object = await getPrivateEditorialCaptureObject({ config, objectKey: row.object_key });
      if (!object || object.body.length !== Number(row.byte_size) || object.contentType !== 'image/webp') {
        return res.status(503).json({ error: 'guided_capture_object_unavailable' });
      }
      captures.push({
        buffer: object.body,
        contentType: object.contentType,
        width: Number(row.width),
        height: Number(row.height)
      });
    }
    const validation = await validateLayoutMissionCaptures({
      mission: { id: mission.id, title: mission.title, instruction: mission.instruction },
      captures
    });
    const validationStatus = validation.passed ? 'approved' : 'needs_more_captures';
    await pool.query(
      `INSERT INTO guided_layout_capture_mission_validations
       (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint,status,result,provider,model,validated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,now())
       ON CONFLICT (user_id,blog_id,capture_run_id,mission_id)
       DO UPDATE SET architecture_fingerprint=EXCLUDED.architecture_fingerprint,
         status=EXCLUDED.status,result=EXCLUDED.result,provider=EXCLUDED.provider,
         model=EXCLUDED.model,validated_at=now()`,
      [grant.user_id, grant.blog_id, grant.capture_run_id, missionId,
        grant.architecture_fingerprint, validationStatus, JSON.stringify(validation),
        validation.provider, validation.model]
    );
    if (validation.passed) {
      await pool.query(
        `UPDATE guided_layout_capture_runs r
         SET status='completed',completed_at=now(),updated_at=now()
         WHERE r.id=$1 AND r.user_id=$2 AND r.blog_id=$3 AND r.status='active'
           AND (SELECT COUNT(*) FROM guided_layout_capture_mission_validations v
                WHERE v.user_id=$2 AND v.blog_id=$3 AND v.capture_run_id=$1
                  AND v.status='approved') = jsonb_array_length($4::jsonb)`,
        [grant.capture_run_id, grant.user_id, grant.blog_id, JSON.stringify(grant.mission_payload || [])]
      );
    }
    return res.json({ validation });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_validation_schema_pending' });
    console.error('[guided-capture-vision-validation]', error?.code || 'validation_failed');
    return res.status(503).json({ error: 'guided_capture_validation_failed' });
  }
});

editorialMediaRouter.get('/guided-captures/validation-status', currentUser, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.query.blogId || '');
  const runId = String(req.query.captureRunId || '');
  if (!/^[1-9]\d*$/.test(blogId) || !UUID_PATTERN.test(runId)) {
    return res.status(400).json({ error: 'guided_capture_run_required' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) {
      return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    }
    const run = await pool.query(
      `SELECT status,architecture_fingerprint,completed_at
       FROM guided_layout_capture_runs
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 LIMIT 1`,
      [runId, req.user.id, blogId]
    );
    if (!run.rowCount) return res.status(404).json({ error: 'guided_capture_run_not_found' });
    const validations = await pool.query(
      `SELECT mission_id,status,result,validated_at
       FROM guided_layout_capture_mission_validations
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3
       ORDER BY validated_at ASC`,
      [req.user.id, blogId, runId]
    );
    return res.json({
      captureRunId: runId,
      status: run.rows[0].status,
      completed: run.rows[0].status === 'completed',
      architectureFingerprint: run.rows[0].architecture_fingerprint,
      completedAt: run.rows[0].completed_at,
      validations: validations.rows
    });
  } catch (error) {
    if (error?.code === '42P01') return res.status(503).json({ error: 'guided_capture_validation_schema_pending' });
    console.error('[guided-capture-validation-status]', error?.code || 'status_failed');
    return res.status(503).json({ error: 'guided_capture_validation_status_failed' });
  }
});

editorialMediaRouter.post('/guided-captures', authenticateGuidedCaptureUpload, parseMediaUpload, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const blogId = String(req.body?.blogId || '');
  const missionId = String(req.body?.missionId || '');
  const missionTitle = String(req.body?.missionTitle || '').trim();
  const order = Number(req.body?.order);
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence || '{}');
  const captureRunId = String(req.body?.captureRunId || '');
  if (!/^[1-9]\d*$/.test(blogId)) return res.status(400).json({ error: 'editorial_media_blog_required' });
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) || !missionTitle || missionTitle.length > 180) return res.status(400).json({ error: 'guided_capture_mission_invalid' });
  if (!Number.isSafeInteger(order) || order < 1 || order > 2147483647) return res.status(400).json({ error: 'guided_capture_order_invalid' });
  if (!/^[a-f0-9]{64}$/.test(architectureFingerprint) || !evidence || !UUID_PATTERN.test(captureRunId)) return res.status(400).json({ error: 'guided_capture_run_required' });
  if (req.captureCompanionGrant &&
      (String(req.captureCompanionGrant.blog_id) !== blogId ||
       String(req.captureCompanionGrant.capture_run_id) !== captureRunId ||
       String(req.captureCompanionGrant.architecture_fingerprint) !== architectureFingerprint)) {
    return res.status(403).json({ error: 'guided_capture_companion_scope_mismatch' });
  }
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
    await reconcileStaleCaptureReservations({ userId: req.user.id, config });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 7319052026))',
        [String(req.user.id)]
      );
      const selected = await client.query(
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
      const run = await client.query(
        `SELECT id FROM guided_layout_capture_runs WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND architecture_fingerprint=$4 AND status='active' FOR UPDATE`,
        [captureRunId, req.user.id, blogId, architectureFingerprint]
      );
      if (!run.rowCount) { const error = new Error('guided_capture_run_not_active'); error.code = 'GUIDED_CAPTURE_RUN_NOT_ACTIVE'; throw error; }

      const existing = await client.query(
        `SELECT
          EXISTS (SELECT 1 FROM guided_layout_captures
                  WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$6 AND sha256=$3) AS duplicate_hash,
          EXISTS (SELECT 1 FROM guided_layout_captures
                  WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$6 AND mission_id=$4 AND capture_order=$5) AS order_conflict`,
        [req.user.id, blogId, digest, missionId, order, captureRunId]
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
          ((SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_captures WHERE user_id=$1) +
           (SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_capture_reservations WHERE user_id=$1))::bigint AS total_bytes,
          ((SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_captures WHERE user_id=$1 AND blog_id=$2) +
           (SELECT COALESCE(SUM(byte_size),0) FROM guided_layout_capture_reservations WHERE user_id=$1 AND blog_id=$2))::bigint AS blog_bytes
`,
        [req.user.id, blogId]
      );
      const q = quota.rows[0];
      if (Number(q.blog_bytes) + image.byteSize > CAPTURE_MAX_BLOG_BYTES ||
          Number(q.total_bytes) + image.byteSize > CAPTURE_MAX_USER_BYTES) {
        const error = new Error('guided_capture_storage_quota_reached');
        error.code = 'GUIDED_CAPTURE_QUOTA_REACHED';
        throw error;
      }
      await client.query(
        `INSERT INTO guided_layout_capture_reservations
         (upload_id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,byte_size,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, req.user.id, blogId, missionId, missionTitle, order, objectKey,
          image.byteSize, digest, architectureFingerprint, captureRunId]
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
      await finalize.query(
        `DELETE FROM guided_layout_capture_mission_validations
         WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3 AND mission_id=$4`,
        [req.user.id, blogId, captureRunId, missionId]
      );
      const result = await finalize.query(
        `INSERT INTO guided_layout_captures
         (id,user_id,blog_id,mission_id,mission_title,capture_order,object_key,mime_type,byte_size,width,height,sha256,architecture_fingerprint,capture_run_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'image/webp',$8,$9,$10,$11,$12,$13)
         RETURNING id,blog_id,mission_id,mission_title,capture_order,mime_type,byte_size,width,height,sha256,architecture_fingerprint,capture_run_id,created_at`,
        [id, req.user.id, saved.blog_id, saved.mission_id, saved.mission_title,
          saved.capture_order, saved.object_key, saved.byte_size, image.width, image.height,
          saved.sha256, saved.architecture_fingerprint, saved.capture_run_id]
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
        // Keep the durable reservation so the stale reconciler can retry this exact key.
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
    if (error?.code === 'GUIDED_CAPTURE_DUPLICATE') return res.status(409).json({ error: 'guided_capture_duplicate' });
    if (error?.code === 'GUIDED_CAPTURE_ORDER_CONFLICT') return res.status(409).json({ error: 'guided_capture_order_conflict' });
    if (error?.code === 'GUIDED_CAPTURE_RESERVATION_MISSING') return res.status(503).json({ error: 'guided_capture_reservation_missing' });
    if (error?.code === '23505' && ['guided_layout_capture_reservations_no_duplicate_hash','guided_layout_captures_no_duplicate_hash','guided_layout_capture_reservations_run_no_duplicate_hash','guided_layout_captures_run_no_duplicate_hash'].includes(error?.constraint)) {
      return res.status(409).json({ error: 'guided_capture_duplicate' });
    }
    if (error?.code === '23505' && ['guided_layout_capture_reservations_mission_order_unique','guided_layout_captures_mission_order_unique','guided_layout_capture_reservations_run_mission_order_unique','guided_layout_captures_run_mission_order_unique'].includes(error?.constraint)) {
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
  const runId = String(req.body?.captureRunId || '');
  const missionId = String(req.body?.missionId || '');
  const architectureFingerprint = String(req.body?.architectureFingerprint || '');
  const evidence = parseEvidence(req.body?.evidence);
  const nextIndex = Number(req.body?.nextIndex);
  if (!/^[1-9]\d*$/.test(blogId) || !UUID_PATTERN.test(runId) ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(missionId) || !/^[a-f0-9]{64}$/.test(architectureFingerprint) ||
      !evidence || !Object.keys(evidence).length || !Number.isInteger(nextIndex) || nextIndex < 1) {
    return res.status(400).json({ error: 'guided_capture_progress_invalid' });
  }
  try {
    if (!await selectedCaptureBlog(req.user.id, blogId)) return res.status(404).json({ error: 'editorial_media_blog_not_selected' });
    const saved = await pool.query(
      `INSERT INTO guided_layout_capture_run_progress
       (user_id,blog_id,capture_run_id,mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at)
       SELECT $1,$2,r.id,$4,$5,$6::jsonb,$7,now(),now()
       FROM guided_layout_capture_runs r
       WHERE r.id=$3 AND r.user_id=$1 AND r.blog_id=$2
         AND r.architecture_fingerprint=$5 AND r.status='active'
         AND EXISTS (SELECT 1 FROM guided_layout_captures c
           WHERE c.user_id=$1 AND c.blog_id=$2 AND c.capture_run_id=r.id
             AND c.mission_id=$4 AND c.architecture_fingerprint=$5 AND c.status='ready')
       ON CONFLICT(user_id,blog_id,capture_run_id,mission_id) DO UPDATE SET
        architecture_fingerprint=EXCLUDED.architecture_fingerprint,evidence=EXCLUDED.evidence,
        next_index=EXCLUDED.next_index,completed_at=now(),updated_at=now()
       RETURNING mission_id,architecture_fingerprint,evidence,next_index,completed_at,updated_at`,
      [req.user.id, blogId, runId, missionId, architectureFingerprint, JSON.stringify(evidence), nextIndex]
    );
    if (!saved.rowCount) return res.status(409).json({ error: 'guided_capture_progress_requires_active_run_evidence' });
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
  const runId = String(req.query.captureRunId || '');
  if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(runId)) return res.status(400).json({ error: 'guided_capture_run_required' });
  const config = getEditorialPrivateCaptureStorageConfig();
  if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
  try {
    const found = await pool.query(
      `SELECT c.object_key,c.mime_type,c.byte_size
       FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.capture_run_id=$3 AND c.status='ready' LIMIT 1`,
      [id, req.user.id, runId]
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

registerGuidedCaptureDeleteRoute(editorialMediaRouter, {
  pool,
  currentUser,
  requireCsrf,
  getStorageConfig: getEditorialPrivateCaptureStorageConfig,
  deleteObject: deleteEditorialMediaObject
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
