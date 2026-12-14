import { verifyProposalBackupIntegrity } from './proposal-backup-integrity.js';
import { compareProposalRemoteHtml } from './proposal-lifecycle.js';
import { validateLivePageIdentity } from './page-identity.js';
import { validatePageContentIdentity } from './page-content-identity.js';

function identityMatches(type, row, live) {
  if (!live) return false;
  if (type === 'article') {
    return String(live.id || '') === String(row.blogger_post_id || '') &&
      String(live.title || '') === String(row.title || '') &&
      String(live.url || '') === String(row.url || '');
  }
  const base = validateLivePageIdentity({
    blogger_page_id: row.blogger_page_id, title: row.title, url: row.url
  }, live);
  const content = validatePageContentIdentity({
    blogger_page_id: row.blogger_page_id, title: row.title, url: row.url,
    content_html: row.previous_html, availability_status: 'available'
  }, live);
  if (!base.matches || !content.matches) {
    console.error('[auto-apply-page-identity-mismatch]', base.reason || 'identity_ok', content.reason || 'content_identity_ok');
  }
  return base.matches && content.matches;
}

export async function processDueAutoApplyJobs({
  pool, query, authForUser, getPost, updatePost, getPage, updatePage, stripHtml, maxJobs = 10
}) {
  const summary = { claimed: 0, applied: 0, blocked: 0, failed: 0, uncertain: 0 };
  for (let count = 0; count < Math.min(10, Math.max(0, Number(maxJobs) || 0)); count += 1) {
    const client = await pool.connect();
    let job = null;
    let row = null;
    let type = null;
    let integrity = null;
    try {
      await client.query('BEGIN');
      const due = await client.query(
        `SELECT * FROM editorial_auto_apply_jobs
         WHERE status='scheduled' AND due_at<=now()
         ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`
      );
      if (!due.rowCount) {
        await client.query('COMMIT');
        break;
      }
      job = due.rows[0];
      type = job.document_type;
      const selected = type === 'article'
        ? await client.query(
          `SELECT pb.*,p.id AS document_id,p.blogger_post_id,p.title,p.url,p.updated_at AS local_updated_at,
                  b.blogger_blog_id
           FROM post_backups pb JOIN posts p ON p.id=pb.post_id
           JOIN blogs b ON b.id=p.blog_id
           JOIN editorial_selected_blogs s ON s.user_id=p.user_id AND s.blog_id=p.blog_id
           WHERE pb.id=$1 AND pb.user_id=$2 AND p.id=$3 AND p.user_id=$2 AND p.blog_id=$4
             AND pb.status='pending'`,
          [job.proposal_id, job.user_id, job.document_id, job.blog_id])
        : await client.query(
          `SELECT pb.*,p.id AS document_id,p.blogger_page_id,p.title,p.url,p.updated_at AS local_updated_at,
                  p.availability_status,b.blogger_blog_id
           FROM page_backups pb JOIN pages p ON p.id=pb.page_id
           JOIN blogs b ON b.id=p.blog_id
           JOIN editorial_selected_blogs s ON s.user_id=p.user_id AND s.blog_id=p.blog_id
           WHERE pb.id=$1 AND pb.user_id=$2 AND p.id=$3 AND p.user_id=$2 AND p.blog_id=$4
             AND pb.status='pending' AND p.availability_status='available'`,
          [job.proposal_id, job.user_id, job.document_id, job.blog_id]);
      if (!selected.rowCount) {
        await client.query(
          `UPDATE editorial_auto_apply_jobs SET status='blocked',failure_code='proposal_or_active_blog_not_eligible',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]);
        await client.query('COMMIT');
        summary.blocked += 1;
        summary.claimed += 1;
        continue;
      }
      row = selected.rows[0];
      const grant = await client.query('SELECT scopes FROM oauth_tokens WHERE user_id=$1', [job.user_id]);
      const grantedScopes = Array.isArray(grant.rows[0]?.scopes) ? grant.rows[0].scopes : [];
      if (!grantedScopes.includes('https://www.googleapis.com/auth/blogger')) {
        await client.query(
          `UPDATE editorial_auto_apply_jobs SET status='blocked',failure_code='blogger_write_scope_required',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]);
        await client.query('COMMIT');
        summary.blocked += 1;
        summary.claimed += 1;
        continue;
      }
      integrity = verifyProposalBackupIntegrity(row);
      if (!integrity.valid || integrity.previousHash !== job.original_html_sha256) {
        await client.query(
          `UPDATE editorial_auto_apply_jobs SET status='blocked',failure_code='backup_integrity_mismatch',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]);
        await client.query('COMMIT');
        summary.blocked += 1;
        summary.claimed += 1;
        continue;
      }
      const proposalTable = type === 'article' ? 'post_backups' : 'page_backups';
      const proposalClaim = await client.query(
        `UPDATE ${proposalTable} SET status='applying' WHERE id=$1 AND user_id=$2 AND status='pending' RETURNING id`,
        [job.proposal_id, job.user_id]);
      if (!proposalClaim.rowCount) {
        await client.query(
          `UPDATE editorial_auto_apply_jobs SET status='blocked',failure_code='proposal_state_changed',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]);
        await client.query('COMMIT');
        summary.blocked += 1;
        summary.claimed += 1;
        continue;
      }
      await client.query(
        `UPDATE editorial_auto_apply_jobs SET status='applying',started_at=now(),
           attempt_count=attempt_count+1,updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]);
      await client.query('COMMIT');
      summary.claimed += 1;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      if (job?.id) {
        await query(
          `UPDATE editorial_auto_apply_jobs SET status='failed',failure_code='claim_failed',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='scheduled'`, [job.id]).catch(() => {});
      }
      summary.failed += 1;
      continue;
    } finally {
      client.release();
    }

    let remoteWriteStarted = false;
    const proposalTable = type === 'article' ? 'post_backups' : 'page_backups';
    try {
      const auth = await authForUser(job.user_id);
      const live = type === 'article'
        ? await getPost(auth, row.blogger_blog_id, row.blogger_post_id)
        : await getPage(auth, row.blogger_blog_id, row.blogger_page_id);
      const comparison = compareProposalRemoteHtml(live?.content, row.previous_html);
      const timestampChanged = row.local_updated_at && live?.updated &&
        new Date(row.local_updated_at).getTime() !== new Date(live.updated).getTime();
      if (!identityMatches(type, row, live) || !comparison.matches || timestampChanged) {
        await query(
          `UPDATE ${proposalTable} SET status='pending' WHERE id=$1 AND user_id=$2 AND status='applying'`,
          [job.proposal_id, job.user_id]);
        await query(
          `UPDATE editorial_auto_apply_jobs SET status='blocked',failure_code='live_document_changed',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='applying'`, [job.id]);
        summary.blocked += 1;
        continue;
      }

      remoteWriteStarted = true;
      if (type === 'article') await updatePost(auth, row.blogger_blog_id, row.blogger_post_id, row.proposed_html);
      else await updatePage(auth, row.blogger_blog_id, row.blogger_page_id, row.proposed_html);
      const verified = type === 'article'
        ? await getPost(auth, row.blogger_blog_id, row.blogger_post_id)
        : await getPage(auth, row.blogger_blog_id, row.blogger_page_id);
      if (verified?.content !== row.proposed_html || !identityMatches(type, row, verified)) {
        await query(
          `UPDATE ${proposalTable} SET status='verification_failed' WHERE id=$1 AND user_id=$2 AND status='applying'`,
          [job.proposal_id, job.user_id]);
        await query(
          `UPDATE editorial_auto_apply_jobs SET status='failed',failure_code='remote_verification_failed',
             finished_at=now(),updated_at=now() WHERE id=$1 AND status='applying'`, [job.id]);
        summary.uncertain += 1;
        continue;
      }

      const finalClient = await pool.connect();
      try {
        await finalClient.query('BEGIN');
        if (type === 'article') {
          await finalClient.query(
            `UPDATE posts SET content_html=$1,content_text=$2,updated_at=COALESCE($3,updated_at)
             WHERE id=$4 AND user_id=$5 AND blog_id=$6`,
            [row.proposed_html, stripHtml(row.proposed_html), verified.updated || null,
              job.document_id, job.user_id, job.blog_id]);
          await finalClient.query(
            `UPDATE post_backups SET status='applied',applied_at=now()
             WHERE id=$1 AND user_id=$2 AND status='applying'`, [job.proposal_id, job.user_id]);
        } else {
          await finalClient.query(
            `UPDATE pages SET content_html=$1,content_text=$2,updated_at=COALESCE($3,updated_at),content_hash=$4
             WHERE id=$5 AND user_id=$6 AND blog_id=$7`,
            [row.proposed_html, stripHtml(row.proposed_html), verified.updated || null,
              integrity.proposedHash, job.document_id, job.user_id, job.blog_id]);
          await finalClient.query(
            `UPDATE page_backups SET status='applied',applied_at=now()
             WHERE id=$1 AND user_id=$2 AND status='applying'`, [job.proposal_id, job.user_id]);
        }
        const done = await finalClient.query(
          `UPDATE editorial_auto_apply_jobs SET status='applied',finished_at=now(),updated_at=now()
           WHERE id=$1 AND status='applying' RETURNING id`, [job.id]);
        if (!done.rowCount) throw new Error('auto_apply_job_state_lost_after_remote_write');
        await finalClient.query(
          `INSERT INTO audit_events(user_id,event_type,details)
           VALUES($1,'proposal_auto_applied',$2)`,
          [job.user_id, JSON.stringify({ jobId: String(job.id), proposalId: String(job.proposal_id),
            documentId: String(job.document_id), documentType: type })]);
        await finalClient.query('COMMIT');
        summary.applied += 1;
      } catch (error) {
        await finalClient.query('ROLLBACK');
        throw error;
      } finally {
        finalClient.release();
      }
    } catch (error) {
      console.error('[auto-apply-job-failed]', String(error?.message || error?.name || 'processing_failed').slice(0, 240));
      const uncertain = remoteWriteStarted;
      await query(
        `UPDATE ${proposalTable} SET status=$1 WHERE id=$2 AND user_id=$3 AND status='applying'`,
        [uncertain ? 'verification_failed' : 'pending', job.proposal_id, job.user_id]).catch(() => {});
      await query(
        `UPDATE editorial_auto_apply_jobs SET status='failed',failure_code=$1,
           finished_at=now(),updated_at=now() WHERE id=$2 AND status='applying'`,
        [uncertain ? 'remote_write_outcome_uncertain' : 'processing_failed', job.id]).catch(() => {});
      if (uncertain) summary.uncertain += 1;
      else summary.failed += 1;
    }
  }
  return summary;
}
