import express from 'express';
import multer from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { currentUser, requireCsrf } from './routes.js';
import {
  getEditorialMediaStorageConfig,
  putEditorialMediaObject,
  deleteEditorialMediaObject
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

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 5, fieldSize: 2048 }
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
  // Convert photographic/editorial uploads to WebP at high quality without reducing
  // their pixel dimensions. Sharp strips EXIF/IPTC/XMP metadata by default.
  // This is a format optimization, not a resize: visual detail is preserved at the
  // original width/height so small or blurred assets are never created by downscaling.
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

editorialMediaRouter.delete('/assets/:assetId', currentUser, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const assetId = String(req.params.assetId || '');
  if (!/^[1-9]\\d*$/.test(assetId)) return res.status(400).json({ error: 'editorial_media_asset_id_invalid' });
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
