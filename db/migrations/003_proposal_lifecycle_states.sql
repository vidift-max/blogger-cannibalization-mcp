-- Reserve explicit in-flight states while a Blogger API write is running.
-- Existing proposal history and statuses are preserved.
ALTER TABLE post_backups
  DROP CONSTRAINT IF EXISTS post_backups_status_check;

ALTER TABLE post_backups
  ADD CONSTRAINT post_backups_status_check
  CHECK (status IN (
    'pending',
    'applying',
    'applied',
    'restoring',
    'restored',
    'rejected'
  ));

CREATE INDEX IF NOT EXISTS post_backups_in_flight_idx
  ON post_backups(user_id, status)
  WHERE status IN ('applying', 'restoring');
