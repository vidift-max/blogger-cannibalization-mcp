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

-- Parent key required for the composite owner-scoped foreign key below.
CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_unique ON blogs(id,user_id);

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


-- Initial official-source knowledge pack. Dates record the verification performed for this release.
-- These records are general guidance, not a promise of AdSense approval.
INSERT INTO editorial_intelligence_knowledge
  (id,category,niches,kind,title,summary,guidance,tags,evidence,advanced_only,status,visibility,reviewed_at)
VALUES
(
  'adsense-site-readiness-unique-content','adsense',ARRAY['general'],'best_practice',
  'AdSense site readiness: original content and clear navigation',
  'Google AdSense recommends that a site have unique, relevant content, clear and easy-to-use navigation, and a good user experience. This readiness page does not specify a fixed article-count threshold; it focuses on the usefulness and experience of the pages.',
  'Examine the whole site and representative pages for original value, usefulness, clear navigation and a complete visitor experience. Do not infer a required number of articles from this page or guarantee approval from this checklist.',
  ARRAY['adsense','original-content','navigation','user-experience'],
  '{"source_label":"Google AdSense Help — Make sure your site pages are ready for AdSense","source_url":"https://support.google.com/adsense/answer/7299563?hl=en","verified_at":"2026-12-29","confidence":"high","note":"Official AdSense readiness guidance; recommendations are not a guarantee of approval."}'::jsonb,
  FALSE,'approved','shared_anonymized',now()
),
(
  'adsense-program-policy-site-behavior','adsense',ARRAY['general'],'official_rule',
  'AdSense program policies: site behavior and deceptive navigation',
  'Google Publisher policies require sites showing ads to be easy to navigate and prohibit malware, unwanted redirects, disruptive pop-ups and deceptive navigation or ad placements that can be mistaken for menus, navigation or download controls.',
  'Review interactive elements, buttons, downloads, menus and ad placements together. Keep advertisements clearly distinguishable from navigation and ensure scripts do not redirect users or interfere with navigation.',
  ARRAY['adsense','publisher-policies','site-behavior','ad-placement'],
  '{"source_label":"Google AdSense Program policies","source_url":"https://support.google.com/adsense/answer/48182?hl=en","verified_at":"2026-12-29","confidence":"high","note":"Official Google Publisher policy source; recheck this source because Google may update policies."}'::jsonb,
  FALSE,'approved','shared_anonymized',now()
),
(
  'adsense-content-quality-rejection-guidance','adsense',ARRAY['general'],'best_practice',
  'AdSense review guidance: sufficient, original and complete content',
  'Google AdSense troubleshooting for rejected sites describes content quality issues as a lack of original, rich content of value to users. It also advises that pages contain sufficient text, complete sentences and paragraphs, and that the site be fully built and launched rather than consisting only of a template.',
  'When a site receives a content-quality rejection, inspect the actual pages and their usefulness, depth, originality, completeness and site readiness. Do not respond by automatically adding a fixed number of posts; identify the specific content gaps first.',
  ARRAY['adsense','content-quality','originality','site-readiness'],
  '{"source_label":"Google AdSense Help — Your AdSense account wasn’t approved","source_url":"https://support.google.com/adsense/answer/81904","verified_at":"2026-12-29","confidence":"high","note":"Official troubleshooting guidance. It does not establish a universal minimum post count."}'::jsonb,
  FALSE,'approved','shared_anonymized',now()
),
(
  'google-search-scaled-content-abuse','search',ARRAY['general'],'official_rule',
  'Google Search spam policy: scaled content abuse',
  'Google Search defines scaled content abuse as producing many pages primarily to manipulate rankings rather than help users, including unoriginal pages generated with AI or other automation that add little or no value. The policy focuses on purpose and value, not on whether AI was used by itself.',
  'Create each article for a real audience need, with original value and editorial review. Avoid mass-producing thin, repetitive or scraped pages, even when they are technically unique or generated with different wording.',
  ARRAY['google-search','spam-policy','scaled-content','ai-content'],
  '{"source_label":"Google Search Central — Spam policies for Google Web Search","source_url":"https://developers.google.com/search/docs/essentials/spam-policies","verified_at":"2026-12-29","confidence":"high","note":"Official Google Search spam policy; applies to Search eligibility and is relevant to content strategy."}'::jsonb,
  FALSE,'approved','shared_anonymized',now()
),
(
  'google-people-first-content-guidance','search',ARRAY['general'],'best_practice',
  'Google Search guidance: people-first content',
  'Google recommends creating content primarily to help people, with a clear audience, first-hand experience or depth where relevant, and enough information for readers to achieve their goals without needing to search again.',
  'Assess whether the article satisfies the reader’s task, demonstrates useful knowledge and provides a complete experience. Do not write to a fixed word count or chase trends without a genuine audience fit.',
  ARRAY['google-search','people-first','helpful-content','editorial-quality'],
  '{"source_label":"Google Search Central — Creating Helpful, Reliable, People-First Content","source_url":"https://developers.google.com/search/docs/fundamentals/creating-helpful-content","verified_at":"2026-12-29","confidence":"high","note":"Official Search guidance; not a guaranteed ranking formula or AdSense approval checklist."}'::jsonb,
  FALSE,'approved','shared_anonymized',now()
)
ON CONFLICT (id) DO NOTHING;
