-- Persist manual ChatGPT research handoffs per user and selected Blogger.
-- The session is private and never publishes to Blogger or executes pasted content.
CREATE TABLE IF NOT EXISTS editorial_research_sessions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL REFERENCES blogs(id) ON DELETE RESTRICT,
  topic TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL CHECK (content_type IN ('article','page')),
  selections JSONB NOT NULL DEFAULT '{}'::jsonb,
  chatgpt_prompt TEXT NOT NULL,
  chatgpt_result TEXT NOT NULL DEFAULT '',
  claude_prompt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'prompt_prepared'
    CHECK (status IN ('prompt_prepared','research_received','claude_brief_ready')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (char_length(chatgpt_prompt) <= 30000),
  CHECK (char_length(chatgpt_result) <= 12000),
  CHECK (char_length(claude_prompt) <= 50000)
);
CREATE INDEX IF NOT EXISTS editorial_research_sessions_user_blog_updated_idx
  ON editorial_research_sessions(user_id, blog_id, updated_at DESC);
