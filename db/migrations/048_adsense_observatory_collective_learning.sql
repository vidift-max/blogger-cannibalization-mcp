-- Private, consent-based AdSense observatory. No collective data is stored in these tables.
-- The AdSense connection is separate from Blogger OAuth and must use adsense.readonly only.
CREATE TABLE IF NOT EXISTS adsense_oauth_connections (
  user_id BIGINT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  encrypted_access_token TEXT,
  encrypted_refresh_token TEXT,
  token_expires_at TIMESTAMPTZ,
  scopes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  consent_version TEXT NOT NULL,
  consented_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT adsense_oauth_readonly_scope_check CHECK (
    cardinality(scopes) = 1 AND
    scopes = ARRAY['https://www.googleapis.com/auth/adsense.readonly']::TEXT[]
  )
);

CREATE TABLE IF NOT EXISTS adsense_site_snapshots (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  site_uri TEXT NOT NULL,
  site_state TEXT CHECK (
    site_state IS NULL OR site_state IN
      ('REQUIRES_REVIEW','GETTING_READY','READY','NEEDS_ATTENTION','UNKNOWN')
  ),
  ads_txt_state TEXT,
  auto_ads_enabled BOOLEAN,
  article_count INTEGER CHECK (article_count IS NULL OR article_count >= 0),
  page_count INTEGER CHECK (page_count IS NULL OR page_count >= 0),
  catalog_complete BOOLEAN NOT NULL DEFAULT FALSE,
  approval_transition_observed_at TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'adsense_management_api_v2',
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT adsense_site_snapshot_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS adsense_site_snapshots_blog_observed_idx
  ON adsense_site_snapshots(user_id,blog_id,site_uri,observed_at DESC);

CREATE TABLE IF NOT EXISTS adsense_report_snapshots (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  site_uri TEXT NOT NULL,
  report_start_date DATE NOT NULL,
  report_end_date DATE NOT NULL,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  currency_code TEXT,
  has_activity BOOLEAN NOT NULL DEFAULT FALSE,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT adsense_report_date_order CHECK (report_end_date >= report_start_date),
  CONSTRAINT adsense_report_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS adsense_report_snapshots_blog_period_idx
  ON adsense_report_snapshots(user_id,blog_id,site_uri,report_end_date DESC);

-- Private observations are never delivered directly to other tenants.
CREATE TABLE IF NOT EXISTS editorial_monetization_observations (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  niche_confirmed TEXT,
  niche_confidence TEXT NOT NULL DEFAULT 'unknown'
    CHECK (niche_confidence IN ('high','medium','low','unknown')),
  approval_state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (approval_state IN ('approved','not_approved','under_review','restricted','unknown')),
  ad_serving_state TEXT NOT NULL DEFAULT 'unknown'
    CHECK (ad_serving_state IN ('observed_impressions','ad_requests_only','code_detected_only','ready_no_activity','not_detected','unknown')),
  current_article_count INTEGER CHECK (current_article_count IS NULL OR current_article_count >= 0),
  current_page_count INTEGER CHECK (current_page_count IS NULL OR current_page_count >= 0),
  historical_article_count INTEGER CHECK (historical_article_count IS NULL OR historical_article_count >= 0),
  approval_date DATE,
  historical_count_evidence TEXT,
  evidence_type TEXT NOT NULL DEFAULT 'owner_reported'
    CHECK (evidence_type IN ('api_observed','owner_reported','public_html_observed','editorial_audit')),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  share_anonymized BOOLEAN NOT NULL DEFAULT FALSE,
  consent_version TEXT,
  consented_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'private'
    CHECK (status IN ('private','pending_review','approved_for_aggregation','rejected','withdrawn')),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT monetization_observation_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
  CONSTRAINT monetization_share_requires_consent CHECK (
    status NOT IN ('pending_review','approved_for_aggregation') OR
    (share_anonymized = TRUE AND consented_at IS NOT NULL AND consent_version IS NOT NULL)
  ),
  CONSTRAINT monetization_historical_count_requires_evidence CHECK (
    historical_article_count IS NULL OR
    (approval_date IS NOT NULL AND historical_count_evidence IS NOT NULL AND length(trim(historical_count_evidence)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS editorial_monetization_observations_review_idx
  ON editorial_monetization_observations(status,share_anonymized,niche_confirmed,created_at DESC);

CREATE INDEX IF NOT EXISTS editorial_monetization_observations_tenant_idx
  ON editorial_monetization_observations(user_id,blog_id,created_at DESC);

-- Only anonymized aggregates with a minimum cohort size can enter shared knowledge.
CREATE TABLE IF NOT EXISTS editorial_monetization_cohorts (
  id UUID PRIMARY KEY,
  niche TEXT NOT NULL,
  subniche TEXT,
  cohort_size INTEGER NOT NULL CHECK (cohort_size >= 0),
  observation_window_start DATE,
  observation_window_end DATE,
  pattern_summary TEXT NOT NULL,
  supporting_evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence TEXT NOT NULL DEFAULT 'medium'
    CHECK (confidence IN ('high','medium','low')),
  causal_claim BOOLEAN NOT NULL DEFAULT FALSE CHECK (causal_claim = FALSE),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','review','approved','retired')),
  CONSTRAINT monetization_approved_cohort_minimum CHECK (status <> 'approved' OR cohort_size >= 5),
  reviewed_by BIGINT REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS editorial_monetization_cohorts_delivery_idx
  ON editorial_monetization_cohorts(status,niche,updated_at DESC);

-- Separate opt-in controls whether a private observation may enter the anonymized review queue.
CREATE TABLE IF NOT EXISTS editorial_monetization_learning_consents (
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  consent_version TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY(user_id,blog_id),
  CONSTRAINT monetization_learning_consent_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

-- Internal mapping supports consent withdrawal and cohort re-review without exposing identities.
CREATE TABLE IF NOT EXISTS editorial_monetization_cohort_members (
  cohort_id UUID NOT NULL REFERENCES editorial_monetization_cohorts(id) ON DELETE CASCADE,
  observation_id UUID NOT NULL REFERENCES editorial_monetization_observations(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(cohort_id,observation_id),
  UNIQUE(observation_id)
);
CREATE INDEX IF NOT EXISTS editorial_monetization_cohort_members_observation_idx
  ON editorial_monetization_cohort_members(observation_id);

-- Separate private assistance consent: does not imply consent to collective anonymized learning.
CREATE TABLE IF NOT EXISTS editorial_adsense_assistance_consents (
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  consent_version TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,blog_id),
  CONSTRAINT adsense_assistance_consent_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);
