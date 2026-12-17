-- Shared PostgreSQL-backed rate-limit windows for horizontally scaled app instances.
-- This migration is explicit and is never applied automatically at service startup.
CREATE TABLE IF NOT EXISTS request_rate_limit_buckets (
  scope TEXT NOT NULL CHECK (scope ~ '^[a-z0-9:_-]{1,80}$'),
  subject_hash CHAR(64) NOT NULL CHECK (subject_hash ~ '^[a-f0-9]{64}$'),
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope,subject_hash,window_start)
);

CREATE INDEX IF NOT EXISTS request_rate_limit_buckets_window_idx
  ON request_rate_limit_buckets(window_start);
