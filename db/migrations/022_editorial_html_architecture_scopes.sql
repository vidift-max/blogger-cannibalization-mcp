-- Permit one active architecture per account and content scope.
-- A 'both' architecture remains a fallback; article/page-specific versions may coexist.
DROP INDEX IF EXISTS editorial_html_architecture_one_active_per_user;
CREATE UNIQUE INDEX IF NOT EXISTS editorial_html_architecture_one_active_per_scope
  ON editorial_html_architecture_versions(user_id, content_type)
  WHERE is_active = TRUE;
