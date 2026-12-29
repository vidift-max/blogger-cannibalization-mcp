// A screen-share permission prompt may remain open while remote control changes.
// Re-check the authoritative local state after the user grants permission.
export function canAcceptCaptureGrant({ remoteControlState, handoffReady }) {
  return remoteControlState === 'running' && handoffReady === true;
}
