-- A user must explicitly confirm an inferred inline image slot before it is used.
-- Production application requires a separate migration approval checkpoint.
ALTER TABLE editorial_media_assets
  ADD COLUMN IF NOT EXISTS slot_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
