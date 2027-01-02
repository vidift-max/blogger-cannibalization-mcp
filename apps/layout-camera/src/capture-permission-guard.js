// A screen-share permission prompt may remain open while remote control changes.
// Re-check the authoritative local state after the user grants permission.
export function isValidRemoteControlSnapshot(control) {
  const rawRevision = control?.revision;
  const hasRevision = typeof rawRevision === 'number' ||
    (typeof rawRevision === 'string' && rawRevision.trim().length > 0);
  const revision = hasRevision ? Number(rawRevision) : NaN;
  return hasRevision && Number.isInteger(revision) && revision >= 0 &&
    ['running', 'paused', 'stopped'].includes(control?.state);
}

export function canAcceptCaptureGrant({ remoteControlState, handoffReady }) {
  return remoteControlState === 'running' && handoffReady === true;
}

// Remote control revisions are monotonic. A response with an older revision,
// or a conflicting state at the same revision, must never overwrite local state.
export function evaluateRemoteControlSnapshot(control, { lastRevision = -1, currentState = 'running' } = {}) {
  if (!isValidRemoteControlSnapshot(control) || !Number.isInteger(lastRevision) || lastRevision < -1 ||
      !['running', 'paused', 'stopped'].includes(currentState)) {
    return { accepted: false, reason: 'invalid_snapshot' };
  }
  const revision = Number(control.revision);
  if (revision < lastRevision) return { accepted: false, reason: 'stale_revision' };
  if (revision === lastRevision) {
    if (control.state !== currentState) return { accepted: false, reason: 'conflicting_revision' };
    return { accepted: false, unchanged: true, reason: 'unchanged' };
  }
  return { accepted: true, revision, previousState: currentState, state: control.state, changed: control.state !== currentState };
}
