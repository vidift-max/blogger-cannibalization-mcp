import express from 'express';
import { parsePositiveBigIntId } from './route-ids.js';
import { verifyProposalBackupIntegrity } from './proposal-backup-integrity.js';

async function runAtomic(pool, query, work) {
  if (!pool) return work(query);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client.query.bind(client));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export function createAutoApplyQueueRouter({ query, pool, currentUser, requireCsrf }) {
  const router = express.Router();

  router.post('/:documentType/:proposalId/schedule', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const type = req.params.documentType;
      const proposalId = parsePositiveBigIntId(req.params.proposalId);
      const documentId = parsePositiveBigIntId(req.body?.documentId);
      if (!['article', 'page'].includes(type) || !proposalId || !documentId) {
        return res.status(400).json({ error: 'invalid_auto_apply_target' });
      }

      const source = type === 'article'
        ? await query(
          `SELECT pb.*,p.id AS document_id,p.blog_id,p.user_id
           FROM post_backups pb JOIN posts p ON p.id=pb.post_id
           JOIN editorial_selected_blogs s ON s.user_id=p.user_id AND s.blog_id=p.blog_id
           WHERE pb.id=$1 AND p.id=$2 AND pb.user_id=$3 AND p.user_id=$3
           AND pb.status='pending'`,
          [proposalId, documentId, req.user.id])
        : await query(
          `SELECT pb.*,p.id AS document_id,p.blog_id,p.user_id
           FROM page_backups pb JOIN pages p ON p.id=pb.page_id
           JOIN editorial_selected_blogs s ON s.user_id=p.user_id AND s.blog_id=p.blog_id
           WHERE pb.id=$1 AND p.id=$2 AND pb.user_id=$3 AND p.user_id=$3
           AND pb.status='pending'`,
          [proposalId, documentId, req.user.id]);

      if (!source.rowCount) return res.status(404).json({ error: 'pending_proposal_not_found_in_active_blog' });
      const backup = source.rows[0];
      const integrity = verifyProposalBackupIntegrity(backup);
      if (!integrity.valid || !backup.previous_html_sha256 || !backup.proposed_html_sha256) {
        return res.status(409).json({
          error: 'proposal_backup_integrity_invalid',
          message: 'A proposta não possui backup SHA-256 íntegro. O agendamento foi recusado.'
        });
      }

      const inserted = await runAtomic(pool, query, async tx => {
        const created = await tx(
          `INSERT INTO editorial_auto_apply_jobs
            (user_id,blog_id,document_type,document_id,proposal_id,original_html_sha256,approved_at,due_at)
           VALUES($1,$2,$3,$4,$5,$6,now(),now()+interval '5 minutes')
           RETURNING id,status,approved_at,due_at`,
          [req.user.id, backup.blog_id, type, documentId, proposalId, backup.previous_html_sha256]);
        await tx(
          `INSERT INTO audit_events(user_id,event_type,details) VALUES($1,'proposal_auto_apply_scheduled',$2)`,
          [req.user.id, JSON.stringify({ jobId: String(created.rows[0].id), proposalId: String(proposalId), documentId: String(documentId), documentType: type })]);
        return created;
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.status(201).json({
        ok: true,
        job: inserted.rows[0],
        message: 'Autorização individual registrada. A contagem de cinco minutos usa o horário do servidor; o cancelamento permanece disponível até o processador assumir o trabalho.'
      });
    } catch (error) {
      if (error?.code === '23505') {
        return res.status(409).json({ error: 'document_already_scheduled', message: 'Este documento já possui uma edição agendada ou em processamento.' });
      }
      if (error?.code === '42P01') return res.status(503).json({ error: 'auto_apply_migration_pending' });
      next(error);
    }
  });

  router.post('/:jobId/cancel', currentUser, requireCsrf, async (req, res, next) => {
    try {
      const jobId = parsePositiveBigIntId(req.params.jobId);
      if (!jobId) return res.status(400).json({ error: 'invalid_auto_apply_job_id' });
      const result = await runAtomic(pool, query, async tx => {
        const cancelled = await tx(
          `UPDATE editorial_auto_apply_jobs
           SET status='cancelled',cancelled_at=now(),updated_at=now()
           WHERE id=$1 AND user_id=$2 AND status='scheduled'
           RETURNING id,status,cancelled_at`,
          [jobId, req.user.id]);
        if (!cancelled.rowCount) return cancelled;
        await tx(
          `INSERT INTO audit_events(user_id,event_type,details) VALUES($1,'proposal_auto_apply_cancelled',$2)`,
          [req.user.id, JSON.stringify({ jobId: String(jobId) })]);
        return cancelled;
      });
      if (!result.rowCount) return res.status(409).json({
        error: 'auto_apply_not_cancellable',
        message: 'O agendamento não está mais aguardando; confira o estado antes de qualquer nova ação.'
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ ok: true, job: result.rows[0] });
    } catch (error) {
      if (error?.code === '42P01') return res.status(503).json({ error: 'auto_apply_migration_pending' });
      next(error);
    }
  });

  router.get('/', currentUser, async (req, res, next) => {
    try {
      const type = req.query.documentType;
      const documentId = parsePositiveBigIntId(req.query.documentId);
      if (!['article', 'page'].includes(type) || !documentId) {
        return res.status(400).json({ error: 'invalid_auto_apply_target' });
      }
      const result = await query(
        `SELECT id,document_type,document_id,proposal_id,status,approved_at,due_at,
                cancelled_at,started_at,finished_at,failure_code
         FROM editorial_auto_apply_jobs
         WHERE user_id=$1 AND document_type=$2 AND document_id=$3
           AND EXISTS(SELECT 1 FROM editorial_selected_blogs s WHERE s.user_id=editorial_auto_apply_jobs.user_id AND s.blog_id=editorial_auto_apply_jobs.blog_id)
         ORDER BY id DESC LIMIT 5`,
        [req.user.id, type, documentId]);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ jobs: result.rows });
    } catch (error) {
      if (error?.code === '42P01') return res.status(503).json({ error: 'auto_apply_migration_pending' });
      next(error);
    }
  });

  return router;
}
