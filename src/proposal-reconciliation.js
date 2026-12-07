import express from 'express';
import { createHash } from 'node:crypto';

export function hashProposalHtml(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

export function classifyProposalRemoteContent({ remoteHtml, previousHtml, proposedHtml }) {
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

export function createProposalReconciliationRouter({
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
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=pb.user_id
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
      const id = String(req.params.id || '');
      if (!/^[1-9]\\d*$/.test(id)) {
        return res.status(400).json({ error: 'invalid_proposal_id' });
      }

      const selected = await query(
        `SELECT pb.id, pb.status, pb.previous_html, pb.proposed_html,
                p.blogger_post_id, p.title, p.url,
                b.blogger_blog_id, b.name AS blog_name
         FROM post_backups pb
         JOIN posts p ON p.id=pb.post_id AND p.user_id=pb.user_id
         JOIN blogs b ON b.id=p.blog_id AND b.user_id=pb.user_id
         WHERE pb.id=$1 AND pb.user_id=$2
           AND pb.status IN ('applying','restoring')
         LIMIT 1`,
        [id, req.user.id]
      );
      if (!selected.rowCount) {
        return res.status(404).json({ error: 'in_flight_proposal_not_found' });
      }

      const row = selected.rows[0];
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

  return router;
}
