-- Shared, reviewed editorial intelligence delivered to each tenant through its own MCP authorization.
-- This table contains only explicitly approved, anonymized knowledge; tenant-private observations stay elsewhere.
CREATE TABLE IF NOT EXISTS editorial_intelligence_knowledge (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'general',
  niches TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  kind TEXT NOT NULL
    CHECK (kind IN ('official_rule','best_practice','observed_pattern','hypothesis')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  guidance TEXT,
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  asset JSONB,
  advanced_only BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','review','approved','retired')),
  visibility TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private','shared_anonymized')),
  reviewed_by BIGINT REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_intelligence_official_evidence_check CHECK (
    kind <> 'official_rule' OR (
      evidence ? 'source_url' AND evidence ? 'verified_at'
    )
  ),
  CONSTRAINT editorial_intelligence_shared_review_check CHECK (
    visibility <> 'shared_anonymized' OR
    (status <> 'approved' OR reviewed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS editorial_intelligence_delivery_idx
  ON editorial_intelligence_knowledge(status, visibility, category, advanced_only, updated_at DESC);

CREATE INDEX IF NOT EXISTS editorial_intelligence_niches_idx
  ON editorial_intelligence_knowledge USING GIN(niches);

-- Audit only that a package was delivered; never store article bodies, prompts, credentials or script contents.
CREATE TABLE IF NOT EXISTS editorial_intelligence_delivery_events (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('standard','advanced')),
  content_type TEXT NOT NULL CHECK (content_type IN ('article','page')),
  knowledge_count INTEGER NOT NULL DEFAULT 0 CHECK (knowledge_count >= 0),
  catalog_complete BOOLEAN NOT NULL DEFAULT FALSE,
  javascript_ready BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_intelligence_delivery_blog_owner_fk
    FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS editorial_intelligence_delivery_user_idx
  ON editorial_intelligence_delivery_events(user_id,blog_id,created_at DESC);
