const ALLOWED_TRANSITIONS = new Set([
  'pending:applying',
  'applying:pending',
  'applying:applied',
  'applied:restoring',
  'restoring:applied',
  'restoring:restored'
]);

/**
 * Compare-and-set proposal state transition.
 * The expected status predicate makes duplicate requests mutually exclusive,
 * even when callers do not share a transaction.
 */
export async function transitionProposalStatus(db, {
  id,
  userId,
  expectedStatus,
  nextStatus
}) {
  const transition = `${expectedStatus}:${nextStatus}`;
  if (!ALLOWED_TRANSITIONS.has(transition)) {
    throw new TypeError('Invalid proposal status transition.');
  }

  const result = await db.query(
    `UPDATE post_backups
     SET status=$1
     WHERE id=$2 AND user_id=$3 AND status=$4
     RETURNING id`,
    [nextStatus, id, userId, expectedStatus]
  );

  return result.rowCount === 1;
}

export const proposalTransitions = Object.freeze([
  ...ALLOWED_TRANSITIONS
]);
