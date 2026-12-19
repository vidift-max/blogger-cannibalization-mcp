export async function deleteGuidedCaptureEvidence({ pool, userId, captureId, runId, deleteObject }) {
  let objectKey;
  let blogId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT c.object_key,c.blog_id,r.status AS run_status
       FROM guided_layout_captures c
       JOIN editorial_selected_blogs s ON s.blog_id=c.blog_id AND s.user_id=c.user_id
       JOIN guided_layout_capture_runs r
         ON r.id=c.capture_run_id AND r.user_id=c.user_id AND r.blog_id=c.blog_id
       WHERE c.id=$1 AND c.user_id=$2 AND c.capture_run_id=$3
         AND c.status IN ('ready','deleting')
       FOR UPDATE OF c`,
      [captureId, userId, runId]
    );
    if (!found.rowCount) {
      await client.query('ROLLBACK');
      return { status: 'not_found' };
    }
    if (found.rows[0].run_status !== 'completed') {
      await client.query('ROLLBACK');
      return { status: 'active_run' };
    }
    objectKey = found.rows[0].object_key;
    blogId = found.rows[0].blog_id;
    await client.query(
      `UPDATE guided_layout_captures SET status='deleting'
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND capture_run_id=$4`,
      [captureId, userId, blogId, runId]
    );
    await client.query(
      `DELETE FROM guided_layout_capture_run_progress
       WHERE user_id=$1 AND blog_id=$2 AND capture_run_id=$3`,
      [userId, blogId, runId]
    );
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }

  // A storage 404 is treated as success by the signed storage adapter.
  // If storage or finalization fails, the durable "deleting" tombstone is retried.
  await deleteObject(objectKey);
  const removed = await pool.query(
    `DELETE FROM guided_layout_captures
     WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND capture_run_id=$4
       AND status='deleting'`,
    [captureId, userId, blogId, runId]
  );
  if (!removed.rowCount) {
    const remaining = await pool.query(
      `SELECT 1 FROM guided_layout_captures
       WHERE id=$1 AND user_id=$2 AND blog_id=$3 AND capture_run_id=$4`,
      [captureId, userId, blogId, runId]
    );
    if (remaining.rowCount) return { status: 'reconciliation_required' };
  }
  return { status: 'deleted', captureId, blogId };
}
