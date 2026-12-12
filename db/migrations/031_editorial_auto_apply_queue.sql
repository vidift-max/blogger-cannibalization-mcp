-- Durable per-document approval for the five-minute delayed correction workflow.
-- Scheduling is separate from proposal creation; no Blogger write is performed by this migration.
CREATE TABLE IF NOT EXISTS editorial_auto_apply_jobs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  blog_id BIGINT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('article','page')),
  document_id BIGINT NOT NULL,
  proposal_id BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','applying','cancelled','applied','failed','blocked')),
  original_html_sha256 CHAR(64) NOT NULL
    CHECK (original_html_sha256 ~ '^[a-f0-9]{64}$'),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at TIMESTAMPTZ NOT NULL,
  cancelled_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  failure_code TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_auto_apply_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT editorial_auto_apply_due_after_approval
    CHECK (due_at >= approved_at + interval '5 minutes'),
  CONSTRAINT editorial_auto_apply_cancel_timestamp
    CHECK ((status <> 'cancelled') OR cancelled_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS editorial_auto_apply_due_idx
  ON editorial_auto_apply_jobs(due_at,id) WHERE status='scheduled';
CREATE INDEX IF NOT EXISTS editorial_auto_apply_user_blog_idx
  ON editorial_auto_apply_jobs(user_id,blog_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_auto_apply_one_active_document
  ON editorial_auto_apply_jobs(user_id,blog_id,document_type,document_id)
  WHERE status IN ('scheduled','applying');
