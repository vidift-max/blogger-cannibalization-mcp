-- External, cross-ecosystem AI monetization research.
-- Only public-source metadata and voluntarily supplied case summaries are stored.
-- Every submission is tenant-attributed for audit, remains pending review, and is never auto-published.
-- PostgreSQL needs an exact unique key for the composite owner foreign keys below.
CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_uidx ON blogs(id,user_id);
CREATE TABLE IF NOT EXISTS external_ai_monetization_research_jobs (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  question TEXT NOT NULL CHECK (length(question) BETWEEN 10 AND 1200),
  niche TEXT,
  provider_focus TEXT NOT NULL DEFAULT 'any'
    CHECK (provider_focus IN ('any','openai_chatgpt','anthropic_claude','other_ai','multi_provider')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','completed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT external_ai_research_job_identity_unique UNIQUE(id,user_id,blog_id),
  CONSTRAINT external_ai_research_job_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS external_ai_research_jobs_tenant_idx
  ON external_ai_monetization_research_jobs(user_id,blog_id,created_at DESC);

CREATE TABLE IF NOT EXISTS external_ai_monetization_cases (
  id UUID PRIMARY KEY,
  research_job_id UUID,
  submitted_by_user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  submitted_for_blog_id BIGINT NOT NULL,
  source_url TEXT,
  source_title TEXT NOT NULL CHECK (length(source_title) BETWEEN 3 AND 300),
  source_type TEXT NOT NULL
    CHECK (source_type IN ('public_case','voluntary_submission','official_document')),
  ai_provider TEXT NOT NULL
    CHECK (ai_provider IN ('openai_chatgpt','anthropic_claude','other_ai','multi_provider','unknown')),
  creation_platform TEXT,
  niche TEXT,
  site_type TEXT,
  reported_result TEXT NOT NULL
    CHECK (reported_result IN ('approved','rejected','under_review','unknown')),
  article_count INTEGER CHECK (article_count IS NULL OR article_count BETWEEN 0 AND 100000),
  page_count INTEGER CHECK (page_count IS NULL OR page_count BETWEEN 0 AND 100000),
  article_count_basis TEXT,
  content_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
  rejection_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  changes_before_result JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_summary TEXT NOT NULL CHECK (length(evidence_summary) BETWEEN 20 AND 3000),
  event_date DATE,
  evidence_level TEXT NOT NULL DEFAULT 'voluntary_unverified'
    CHECK (evidence_level IN ('official_verified','public_documented','voluntary_unverified','model_hypothesis')),
  review_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('pending_review','approved','rejected','withdrawn')),
  reviewer_user_id BIGINT REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT external_ai_case_research_job_owner_fk
    FOREIGN KEY (research_job_id,submitted_by_user_id,submitted_for_blog_id)
    REFERENCES external_ai_monetization_research_jobs(id,user_id,blog_id) ON DELETE RESTRICT,
  CONSTRAINT external_ai_case_source_provenance CHECK (
    (source_type='voluntary_submission' AND (source_url IS NULL OR source_url ~ '^https://')) OR
    (source_type IN ('public_case','official_document') AND source_url ~ '^https://')
  ),
  CONSTRAINT external_ai_case_blog_owner_fk
    FOREIGN KEY (submitted_for_blog_id,submitted_by_user_id)
    REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT external_ai_case_article_count_basis CHECK (
    article_count IS NULL OR (article_count_basis IS NOT NULL AND length(trim(article_count_basis)) > 0)
  ),
  CONSTRAINT external_ai_case_approval_requires_review CHECK (
    review_status <> 'approved' OR (reviewer_user_id IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS external_ai_monetization_cases_review_idx
  ON external_ai_monetization_cases(review_status,ai_provider,niche,created_at DESC);
CREATE INDEX IF NOT EXISTS external_ai_monetization_cases_tenant_idx
  ON external_ai_monetization_cases(submitted_by_user_id,submitted_for_blog_id,created_at DESC);
CREATE INDEX IF NOT EXISTS external_ai_monetization_cases_job_idx
  ON external_ai_monetization_cases(research_job_id,created_at DESC);

-- Only reviewed, approved records are visible to MCP research clients.
CREATE VIEW external_ai_monetization_approved_findings AS
SELECT id,source_url,source_title,source_type,ai_provider,creation_platform,niche,site_type,
       reported_result,article_count,page_count,article_count_basis,content_factors,
       rejection_reasons,changes_before_result,evidence_summary,event_date,evidence_level,
       reviewed_at,created_at
FROM external_ai_monetization_cases
WHERE review_status='approved';
