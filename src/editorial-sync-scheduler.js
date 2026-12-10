export async function runEditorialSyncBatch({
  query,
  refresh,
  batchSize = 5
}) {
  if (typeof query !== 'function' || typeof refresh !== 'function') {
    throw new TypeError('editorial_sync_scheduler_dependencies_required');
  }
  const limit = Math.min(10, Math.max(1, Math.trunc(Number(batchSize) || 5)));
  const candidates = await query(
    `SELECT b.user_id, b.id AS blog_id, b.synced_at AS oldest_sync
     FROM blogs b
     JOIN user_subscriptions s ON s.user_id=b.user_id
     JOIN plans p ON p.plan_key=s.plan_key AND p.active=TRUE
     WHERE b.is_active=TRUE
       AND (
         s.status='active'
         OR (s.status='trialing' AND (s.current_period_end IS NULL OR s.current_period_end>now()))
         OR (s.status IN ('past_due','canceled') AND s.current_period_end>now())
       )
     ORDER BY b.synced_at NULLS FIRST,b.user_id
     LIMIT $1`,
    [limit]
  );
  const results = [];
  for (const candidate of candidates.rows) {
    const userId = Number(candidate.user_id);
    try {
      const blogId = String(candidate.blog_id);
      const result = await refresh(userId, blogId);
      results.push({
        user_id: userId,
        blog_id: blogId,
        status: result?.error ? 'error' : Number(result?.failed_blogs || 0) > 0 ? 'partial' : 'success',
        error: result?.error || null,
        total_blogs: Number(result?.total_blogs || 0),
        successful_blogs: Number(result?.successful_blogs || 0),
        failed_blogs: Number(result?.failed_blogs || 0),
        skipped_blogs: Number(result?.skipped_blogs || 0)
      });
    } catch {
      results.push({ user_id: userId, status: 'error', error: 'sync_failed' });
    }
  }
  const failedUsers = results.filter(item => item.status === 'error' || item.status === 'partial').length;
  return {
    ok: failedUsers === 0,
    batch_size: limit,
    processed_users: results.length,
    successful_users: results.filter(item => item.status === 'success').length,
    failed_users: failedUsers,
    partial_users: results.filter(item => item.status === 'partial').length,
    results
  };
}
