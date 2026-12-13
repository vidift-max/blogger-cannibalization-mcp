
import express from 'express';
import { parsePositiveBigIntId } from './route-ids.js';
import { query } from './db.js';

export function createZipImportRouter({
  currentUser,
  requireCsrf,
  audit
}) {
  const router = express.Router();

  // ZIP correction import was retired in favor of reviewing each proposal in-platform.
  // Keep a clear response for stale clients; existing proposals and backups remain available.
  router.post(
    '/blogs/:blogId/import-corrections',
    currentUser,
    requireCsrf,
    (_req, res) => res.status(410).json({
      error: 'zip_import_removed',
      message: 'A importação ZIP foi descontinuada. Revise as correções individualmente na plataforma.'
    })
  );

  router.get(
    '/proposals/:id',
    currentUser,
    async (req, res, next) => {
      try {
        const proposalId = parsePositiveBigIntId(req.params.id);
        if (!proposalId) return res.status(400).json({ error: 'invalid_proposal_id' });
        const result = await query(
          `SELECT
             pb.id,
             pb.post_id,
             pb.status,
             pb.previous_html,
             pb.proposed_html,
             pb.change_count,
             pb.created_at,
             p.title,
             p.url
           FROM post_backups pb
           JOIN posts p ON p.id=pb.post_id
           JOIN editorial_selected_blogs selected
             ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
           WHERE pb.id=$1
             AND pb.user_id=$2
             AND p.user_id=$2`,
          [proposalId, req.user.id]
        );

        if (!result.rowCount) {
          return res.status(404).json({
            error: 'proposal_not_found'
          });
        }

        res.json({ proposal: result.rows[0] });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/proposals/:id/reject',
    currentUser,
    requireCsrf,
    async (req, res, next) => {
      try {
        const proposalId = parsePositiveBigIntId(req.params.id);
        if (!proposalId) return res.status(400).json({ error: 'invalid_proposal_id' });

        const result = await query(
          `UPDATE post_backups pb
           SET status='rejected'
           FROM posts p
           JOIN editorial_selected_blogs selected
             ON selected.user_id=p.user_id AND selected.blog_id=p.blog_id
           WHERE pb.post_id=p.id
             AND pb.id=$1
             AND pb.user_id=$2
             AND p.user_id=$2
             AND pb.status='pending'
           RETURNING pb.id,pb.status`,
          [proposalId, req.user.id]
        );

        if (!result.rowCount) {
          return res.status(404).json({
            error: 'pending_proposal_not_found'
          });
        }

        await audit(req.user.id, 'proposal_rejected', {
          proposalId: result.rows[0].id
        });

        res.json({
          ok: true,
          proposal: result.rows[0]
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
