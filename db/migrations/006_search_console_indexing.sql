-- Search Console indexing diagnostics and sitemap actions for connected Blogger sites.
-- Stores inspection snapshots only; does not modify published Blogger content.
CREATE TABLE IF NOT EXISTS search_console_inspections (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  site_url TEXT NOT NULL,
  verdict TEXT,
  coverage_state TEXT,
  indexing_state TEXT,
  robots_txt_state TEXT,
  page_fetch_state TEXT,
  google_canonical TEXT,
  user_canonical TEXT,
  last_crawl_time TIMESTAMPTZ,
  referring_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  sitemap JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_result JSONB NOT NULL DEFAULT '{}'::jsonb,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(blog_id, url)
);
CREATE INDEX IF NOT EXISTS search_console_inspections_blog_time_idx
  ON search_console_inspections(user_id, blog_id, inspected_at DESC);
