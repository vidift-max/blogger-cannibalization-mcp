-- Keep article backup state aligned with the auto-apply processor.
-- A remote write whose read-back cannot be verified is not safe to retry or restore
-- automatically; preserve that uncertainty explicitly until it is reviewed.
-- Back up the database and review pending migrations before applying in production.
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
    'rejected',
    'verification_failed'
  ));
