import { deleteGuidedCaptureEvidence } from './guided-capture-delete.js';

export function registerGuidedCaptureDeleteRoute(router, {
  pool,
  currentUser,
  requireCsrf,
  getStorageConfig,
  deleteObject
}) {
  if (!pool || typeof currentUser !== 'function' || typeof requireCsrf !== 'function' ||
      typeof getStorageConfig !== 'function' || typeof deleteObject !== 'function') {
    throw new TypeError('guided_capture_delete_route_dependencies_required');
  }

  router.delete('/guided-captures/:captureId', currentUser, requireCsrf, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    const id = String(req.params.captureId || '');
    const runId = String(req.query.captureRunId || '');
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(id) || !uuidPattern.test(runId)) {
      return res.status(400).json({ error: 'guided_capture_run_required' });
    }
    const config = getStorageConfig();
    if (!config) return res.status(503).json({ error: 'guided_capture_private_storage_not_configured' });
    try {
      const result = await deleteGuidedCaptureEvidence({
        pool,
        userId: req.user.id,
        captureId: id,
        runId,
        deleteObject: objectKey => deleteObject({ config, objectKey })
      });
      if (result.status === 'not_found') return res.status(404).json({ error: 'guided_capture_not_found' });
      if (result.status === 'active_run') return res.status(409).json({ error: 'guided_capture_active_run_deletion_blocked' });
      if (result.status === 'reconciliation_required') {
        return res.status(503).json({ error: 'guided_capture_delete_reconciliation_required' });
      }
      return res.json({ ok: true, deletedCaptureId: id, missionProgressReset: true });
    } catch (error) {
      console.error('[guided-capture-delete]', error?.code || 'delete_failed');
      return res.status(503).json({ error: 'guided_capture_delete_retry_required' });
    }
  });
  return router;
}
