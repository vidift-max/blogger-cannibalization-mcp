-- GA4 property association and cached page-level views.
-- This migration does not touch Blogger content or OAuth credentials.
ALTER TABLE blogs
  ADD COLUMN IF NOT EXISTS ga4_property_id TEXT;

CREATE TABLE IF NOT EXISTS ga4_pageview_cache (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL CHECK (content_type IN ('articles','pages')),
  host_name TEXT NOT NULL DEFAULT '',
  page_path TEXT NOT NULL,
  page_views BIGINT NOT NULL CHECK (page_views >= 0),
  period_key TEXT NOT NULL DEFAULT 'last_28_days',
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(blog_id, content_type, host_name, page_path, period_key)
);

CREATE INDEX IF NOT EXISTS ga4_pageview_cache_lookup_idx
  ON ga4_pageview_cache(user_id, blog_id, content_type, period_key, fetched_at DESC);
