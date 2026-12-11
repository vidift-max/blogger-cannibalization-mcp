-- Persist exactly one selected Blogger per account and bind it to ownership.
-- Changing selection invalidates every existing MCP token for another Blogger.
CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_unique_idx
  ON blogs(id, user_id);

CREATE TABLE IF NOT EXISTS editorial_selected_blogs (
  user_id BIGINT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  blog_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT editorial_selected_blogs_owner_fk
    FOREIGN KEY (blog_id, user_id)
    REFERENCES blogs(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT editorial_selected_blogs_unique_blog UNIQUE (user_id, blog_id)
);

CREATE INDEX IF NOT EXISTS editorial_selected_blogs_blog_idx
  ON editorial_selected_blogs(blog_id);
