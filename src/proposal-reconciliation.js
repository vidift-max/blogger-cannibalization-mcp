import express from 'express';
import { createHash } from 'node:crypto';
import { parsePositiveBigIntId } from './route-ids.js';
import { verifyProposalBackupIntegrity, proposalBackupIntegritySchemaReady } from './proposal-backup-integrity.js';

export function hashProposalHtml(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

export function classifyProposalRemoteContent({ remoteHtml, previousHtml, proposedHtml }) {
  // Missing or malformed snapshots must never be coerced to empty strings:
  // doing so could make a damaged backup appear to match live Blogger content.
  if (typeof remoteHtml !== 'string' ||
      typeof previousHtml !== 'string' ||
      typeof proposedHtml !== 'string') {
    return {
      classification: 'snapshot_unavailable',
      remoteHash: null,
      previousHash: null,
      proposedHash: null,
      matchesPrevious: false,
      matchesProposed: false
    };
  }

  const remoteHash = hashProposalHtml(remoteHtml);
  const previousHash = hashProposalHtml(previousHtml);
  const proposedHash = hashProposalHtml(proposedHtml);
  const matchesPrevious = remoteHash === previousHash;
  const matchesProposed = remoteHash === proposedHash;

  let classification = 'remote_differs_from_both';
  if (matchesPrevious && matchesProposed) classification = 'remote_matches_both';
  else if (matchesProposed) classification = 'remote_matches_proposed';
  else if (matchesPrevious) classification = 'remote_matches_previous';

  return {
    classification,
    remoteHash,
    previousHash,
    proposedHash,
    matchesPrevious,
    matchesProposed
  };
}

export function proposalResolutionOutcome(status, classification) {
  if (status === 'applying' && classification === 'remote_matches_proposed') return 'applied';
  if (status === 'applying' && classification === 'remote_matches_previous') return 'pending';
  if (status === 'restoring' && classification === 'remote_matches_previous') return 'restored';
  if (status === 'restoring' && classification === 'remote_matches_proposed') return 'applied';
  return null;
}

export function createProposalReconciliationRouter({
  pool,
  stripHtml,
  currentUser,
  requireCsrf,
  query,
  authForUser,
  getPost,
  audit
}) {
  const router = express.Router();

  router.get('/proposals/reconciliation', currentUser, async (req, res, next) => {
    try {
      const result = await query(
        `SELECT pb.id, pb.status, pb.created_at,
                p.title, p.url, p.blogger_post_id,
                b.name AS blog_name
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=pb.user_id AND b.is_active=TRUE
         WHERE pb.user_id=$1
           AND pb.status IN ('applying','restoring')
         ORDER BY pb.created_at ASC, pb.id ASC
         LIMIT 50`,
        [req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        proposals: result.rows.map(row => ({
          id: row.id,
          status: row.status,
          createdAt: row.created_at,
          title: row.title,
          url: row.url,
          blogName: row.blog_name
        }))
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/proposals/:id/reconcile', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const id = parsePositiveBigIntId(req.params.id);
      if (!id) return res.status(400).json({ error: 'invalid_proposal_id' });
      if (!await proposalBackupIntegritySchemaReady(query)) {
        return res.status(503).json({ error: 'proposal_backup_integrity_migration_pending' });
      }

      const selected = await query(
        `SELECT pb.id, pb.status, pb.previous_html, pb.proposed_html,
                pb.previous_html_sha256, pb.proposed_html_sha256, pb.integrity_version,
                p.blogger_post_id, p.title, p.url,
                b.blogger_blog_id, b.name AS blog_name
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=pb.user_id AND b.is_active=TRUE
         WHERE pb.id=$1 AND pb.user_id=$2
           AND pb.status IN ('applying','restoring')
         LIMIT 1`,
        [id, req.user.id]
      );
      if (!selected.rowCount) {
        return res.status(404).json({ error: 'in_flight_proposal_not_found' });
      }

      const row = selected.rows[0];
      const backupIntegrity = verifyProposalBackupIntegrity(row);
      if (!backupIntegrity.valid) {
        return res.status(409).json({ error: 'proposal_backup_integrity_unverified', reason: backupIntegrity.reason });
      }
      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      if (!live || typeof live.content !== 'string') {
        return res.status(502).json({ error: 'blogger_content_unavailable' });
      }

      const result = classifyProposalRemoteContent({
        remoteHtml: live.content,
        previousHtml: row.previous_html,
        proposedHtml: row.proposed_html
      });

      const current = await query(
        'SELECT status FROM post_backups WHERE id=$1 AND user_id=$2',
        [id, req.user.id]
      );
      if (!current.rowCount || current.rows[0].status !== row.status) {
        return res.status(409).json({
          error: 'proposal_state_changed_during_check',
          message: 'O estado da proposta mudou durante a consulta. Atualize a lista e faça uma nova verificação.'
        });
      }

      const checkedAt = new Date().toISOString();
      await audit(req.user.id, 'proposal_remote_reconciliation_checked', {
        proposalId: String(row.id),
        blogName: row.blog_name,
        status: row.status,
        classification: result.classification,
        remoteHash: result.remoteHash,
        previousHash: result.previousHash,
        proposedHash: result.proposedHash,
        bloggerUpdatedAt: live.updated || null,
        checkedAt
      });

      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        ok: true,
        readOnly: true,
        proposal: {
          id: row.id,
          status: row.status,
          title: row.title,
          url: row.url
        },
        checkedAt,
        bloggerUpdatedAt: live.updated || null,
        ...result,
        nextStep: 'manual_review_required'
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/proposals/:id/resolve', currentUser, requireCsrf, async (req, res, next) => {
    const id = parsePositiveBigIntId(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid_proposal_id' });
    if (!await proposalBackupIntegritySchemaReady(query)) {
      return res.status(503).json({ error: 'proposal_backup_integrity_migration_pending' });
    }
    const { confirmResolution, expectedStatus, expectedClassification, checkedAt } = req.body || {};
    if (confirmResolution !== true ||
        !['applying', 'restoring'].includes(expectedStatus) ||
        !['remote_matches_proposed', 'remote_matches_previous'].includes(expectedClassification) ||
        typeof checkedAt !== 'string' || !Number.isFinite(Date.parse(checkedAt)) ||
        Date.now() - Date.parse(checkedAt) > 10 * 60 * 1000 ||
        Date.parse(checkedAt) > Date.now() + 60 * 1000) {
      return res.status(400).json({ error: 'explicit_recent_reconciliation_required' });
    }

    let client;
    try {
      const selected = await query(
        `SELECT pb.id, pb.status, pb.previous_html, pb.proposed_html,
                pb.previous_html_sha256, pb.proposed_html_sha256, pb.integrity_version, pb.post_id,
                p.blogger_post_id, p.title, p.url,
                b.blogger_blog_id, b.name AS blog_name
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=pb.user_id AND b.is_active=TRUE
         WHERE pb.id=$1 AND pb.user_id=$2
           AND pb.status IN ('applying','restoring')
         LIMIT 1`,
        [id, req.user.id]
      );
      if (!selected.rowCount) return res.status(404).json({ error: 'in_flight_proposal_not_found' });
      const row = selected.rows[0];
      const backupIntegrity = verifyProposalBackupIntegrity(row);
      if (!backupIntegrity.valid) {
        return res.status(409).json({ error: 'proposal_backup_integrity_unverified', reason: backupIntegrity.reason });
      }
      if (row.status !== expectedStatus) {
        return res.status(409).json({ error: 'proposal_state_changed', message: 'O estado mudou. Faça uma nova verificação.' });
      }

      // Re-read Blogger immediately before resolving; this endpoint never writes to Blogger.
      const auth = await authForUser(req.user.id);
      const live = await getPost(auth, row.blogger_blog_id, row.blogger_post_id);
      if (!live || typeof live.content !== 'string') {
        return res.status(502).json({ error: 'blogger_content_unavailable' });
      }
      const result = classifyProposalRemoteContent({
        remoteHtml: live.content,
        previousHtml: row.previous_html,
        proposedHtml: row.proposed_html
      });
      if (result.classification !== expectedClassification) {
        return res.status(409).json({
          error: 'blogger_content_changed_since_review',
          message: 'O conteúdo no Blogger mudou desde a verificação. Nenhum status foi alterado; faça uma nova verificação.'
        });
      }
      const nextStatus = proposalResolutionOutcome(row.status, result.classification);
      if (!nextStatus) {
        return res.status(409).json({ error: 'ambiguous_remote_content', message: 'O resultado não permite uma resolução segura.' });
      }

      client = await pool.connect();
      await client.query('BEGIN');
      const locked = await client.query(
        `SELECT id, status, post_id, previous_html, proposed_html,
                previous_html_sha256, proposed_html_sha256, integrity_version
         FROM post_backups WHERE id=$1 AND user_id=$2 FOR UPDATE`,
        [id, req.user.id]
      );
      if (!locked.rowCount || locked.rows[0].status !== row.status) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'proposal_state_changed', message: 'A proposta foi alterada por outra operação.' });
      }
      const lockedIntegrity = verifyProposalBackupIntegrity(locked.rows[0]);
      if (!lockedIntegrity.valid ||
          locked.rows[0].previous_html !== row.previous_html ||
          locked.rows[0].proposed_html !== row.proposed_html ||
          locked.rows[0].previous_html_sha256 !== row.previous_html_sha256 ||
          locked.rows[0].proposed_html_sha256 !== row.proposed_html_sha256) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'proposal_backup_changed_during_resolution' });
      }
      const html = nextStatus === 'applied' ? row.proposed_html : row.previous_html;
      const postUpdate = await client.query(
        `UPDATE posts SET content_html=$1, content_text=$2,
           updated_at=COALESCE($3, updated_at)
         WHERE id=$4 AND user_id=$5`,
        [html, stripHtml(html), live.updated || null, row.post_id, req.user.id]
      );
      if (postUpdate.rowCount !== 1) throw new Error('proposal_post_missing_during_resolution');
      const statusUpdate = await client.query(
        `UPDATE post_backups SET status=$1,
           applied_at=CASE WHEN $1='applied' THEN COALESCE(applied_at, now()) ELSE applied_at END,
           restored_at=CASE WHEN $1='restored' THEN COALESCE(restored_at, now()) ELSE restored_at END
         WHERE id=$2 AND user_id=$3 AND status=$4 RETURNING id`,
        [nextStatus, id, req.user.id, row.status]
      );
      if (statusUpdate.rowCount !== 1) throw new Error('proposal_state_transition_lost_during_resolution');
      await client.query(
        `INSERT INTO audit_events(user_id,event_type,details)
         VALUES($1,'proposal_state_resolved_after_reconciliation',$2)`,
        [req.user.id, JSON.stringify({
          proposalId: String(row.id), blogName: row.blog_name,
          previousStatus: row.status, nextStatus,
          classification: result.classification,
          remoteHash: result.remoteHash,
          previousHash: result.previousHash,
          proposedHash: result.proposedHash,
          checkedAt, resolvedAt: new Date().toISOString(),
          source: 'explicit_user_confirmation'
        })]
      );
      await client.query('COMMIT');
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, proposalId: row.id, previousStatus: row.status, status: nextStatus, bloggerWritePerformed: false });
    } catch (error) {
      if (client) {
        try { await client.query('ROLLBACK'); } catch {}
      }
      return next(error);
    } finally {
      client?.release();
    }
  });

  return router;
}
