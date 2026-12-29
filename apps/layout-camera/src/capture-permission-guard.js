// A screen-share permission prompt may remain open while remote control changes.
// Re-check the authoritative local state after the user grants permission.
export function isValidRemoteControlSnapshot(control) {
  const revision = Number(control?.revision);
  return Number.isInteger(revision) && revision >= 0 &&
    ['running', 'paused', 'stopped'].includes(control?.state);
}

export function canAcceptCaptureGrant({ remoteControlState, handoffReady }) {
  return remoteControlState === 'running' && handoffReady === true;
}
