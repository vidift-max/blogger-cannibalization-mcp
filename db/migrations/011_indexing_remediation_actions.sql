-- Tenant-scoped, auditable remediation queue foundation.
-- This table stores proposed actions only; it does not execute Blogger or Google writes.
CREATE TABLE IF NOT EXISTS indexing_remediation_actions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  action_code TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('search_console','on_page_audit','system')),
  priority TEXT NOT NULL CHECK (priority IN ('CRITICAL','HIGH','MEDIUM','LOW')),
  execution_mode TEXT NOT NULL CHECK (execution_mode IN ('automatic_diagnostic','approval_required')),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','approved','rejected','executing','completed','failed','cancelled')),
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  idempotency_key TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome JSONB,
  approved_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, blog_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS indexing_remediation_actions_queue_idx
  ON indexing_remediation_actions(user_id, blog_id, status, priority, created_at);
