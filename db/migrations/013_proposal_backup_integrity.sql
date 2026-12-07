-- Persist SHA-256 fingerprints for both snapshots in every new proposal.
-- Existing rows remain version 0 / unverified: never silently bless historical
-- HTML by hashing it after the fact.
ALTER TABLE post_backups
  ADD COLUMN IF NOT EXISTS previous_html_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS proposed_html_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS integrity_version SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS integrity_recorded_at TIMESTAMPTZ;

ALTER TABLE post_backups
  DROP CONSTRAINT IF EXISTS post_backups_integrity_check;

ALTER TABLE post_backups
  ADD CONSTRAINT post_backups_integrity_check
  CHECK (
    (
      integrity_version = 0
      AND previous_html_sha256 IS NULL
      AND proposed_html_sha256 IS NULL
      AND integrity_recorded_at IS NULL
    )
    OR
    (
      integrity_version = 1
      AND previous_html_sha256 IS NOT NULL
      AND previous_html_sha256 ~ '^[a-f0-9]{64}$'
      AND proposed_html_sha256 IS NOT NULL
      AND proposed_html_sha256 ~ '^[a-f0-9]{64}$'
      AND integrity_recorded_at IS NOT NULL
    )
  );
