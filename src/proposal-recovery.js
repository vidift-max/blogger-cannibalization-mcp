export function classifyInterruptedProposal({
  operation,
  liveContent,
  liveUpdatedAt,
  previousHtml,
  proposedHtml,
  baseUpdatedAt,
  appliedVersionUpdatedAt
}) {
  const liveTime = Date.parse(liveUpdatedAt || '');
  if (!Number.isFinite(liveTime)) return { outcome: 'conflict', reason: 'live_version_unavailable' };

  if (operation === 'applying') {
    const baseTime = Date.parse(baseUpdatedAt || '');
    if (!Number.isFinite(baseTime)) return { outcome: 'conflict', reason: 'base_version_unavailable' };
    if (liveContent === proposedHtml && liveTime !== baseTime) {
      return { outcome: 'applied', updatedAt: liveUpdatedAt };
    }
    if (liveContent === previousHtml && liveTime === baseTime) {
      return { outcome: 'pending', reason: 'remote_write_not_observed' };
    }
    return { outcome: 'conflict', reason: 'remote_content_or_version_diverged' };
  }

  if (operation === 'restoring') {
    const appliedTime = Date.parse(appliedVersionUpdatedAt || '');
    if (!Number.isFinite(appliedTime)) return { outcome: 'conflict', reason: 'applied_version_unavailable' };
    if (liveContent === previousHtml && liveTime !== appliedTime) {
      return { outcome: 'restored', updatedAt: liveUpdatedAt };
    }
    if (liveContent === proposedHtml && liveTime === appliedTime) {
      return { outcome: 'applied', reason: 'restore_write_not_observed' };
    }
    return { outcome: 'conflict', reason: 'remote_content_or_version_diverged' };
  }

  return { outcome: 'conflict', reason: 'unsupported_operation' };
}
