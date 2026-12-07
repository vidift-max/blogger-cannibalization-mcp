-- Durable PageSpeed batch queue. Processing is request-driven so it adds no worker service cost.
CREATE TABLE IF NOT EXISTS pagespeed_batches (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','partial','failed')),
  total_items INTEGER NOT NULL CHECK (total_items > 0),
  completed_items INTEGER NOT NULL DEFAULT 0 CHECK (completed_items >= 0),
  failed_items INTEGER NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS pagespeed_batches_user_created_idx
  ON pagespeed_batches(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pagespeed_batch_items (
  id BIGSERIAL PRIMARY KEY,
  batch_id BIGINT NOT NULL REFERENCES pagespeed_batches(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  strategy TEXT NOT NULL CHECK (strategy IN ('mobile','desktop')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  report_id BIGINT REFERENCES pagespeed_reports(id) ON DELETE SET NULL,
  error_code TEXT,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(batch_id,url,strategy)
);
CREATE INDEX IF NOT EXISTS pagespeed_batch_items_next_idx
  ON pagespeed_batch_items(batch_id,status,id);
