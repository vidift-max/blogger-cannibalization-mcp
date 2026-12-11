-- Scope reusable HTML architecture and automatically extracted CSS/JS to the selected Blogger.
-- Existing account-wide versions are assigned to the account's current selection. The migration fails closed if any legacy row cannot be assigned.
ALTER TABLE editorial_html_architecture_versions ADD COLUMN IF NOT EXISTS blog_id BIGINT;
UPDATE editorial_html_architecture_versions a SET blog_id=s.blog_id
FROM editorial_selected_blogs s WHERE s.user_id=a.user_id AND a.blog_id IS NULL;

ALTER TABLE editorial_asset_library_versions ADD COLUMN IF NOT EXISTS blog_id BIGINT;
UPDATE editorial_asset_library_versions a SET blog_id=s.blog_id
FROM editorial_selected_blogs s WHERE s.user_id=a.user_id AND a.blog_id IS NULL;

DO $body$
BEGIN
  IF EXISTS (SELECT 1 FROM editorial_html_architecture_versions WHERE blog_id IS NULL)
     OR EXISTS (SELECT 1 FROM editorial_asset_library_versions WHERE blog_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot scope legacy editorial assets: select a Blogger for every account with existing versions, then rerun migration 030';
  END IF;
END $body$;

CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_id_key ON blogs(id,user_id);

ALTER TABLE editorial_html_architecture_versions
  DROP CONSTRAINT IF EXISTS editorial_html_architecture_versions_user_id_version_no_key;
ALTER TABLE editorial_html_architecture_versions
  ADD CONSTRAINT editorial_html_architecture_user_blog_version_key UNIQUE(user_id,blog_id,version_no);
ALTER TABLE editorial_asset_library_versions
  DROP CONSTRAINT IF EXISTS editorial_asset_library_versions_user_id_version_no_key;
ALTER TABLE editorial_asset_library_versions
  ADD CONSTRAINT editorial_asset_library_user_blog_version_key UNIQUE(user_id,blog_id,version_no);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_html_architecture_blog_owner_fk') THEN
    ALTER TABLE editorial_html_architecture_versions ADD CONSTRAINT editorial_html_architecture_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_asset_library_blog_owner_fk') THEN
    ALTER TABLE editorial_asset_library_versions ADD CONSTRAINT editorial_asset_library_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
END $$;

DROP INDEX IF EXISTS editorial_html_architecture_one_active_per_scope;
CREATE UNIQUE INDEX IF NOT EXISTS editorial_html_architecture_one_active_per_blog_scope
  ON editorial_html_architecture_versions(user_id,blog_id,content_type)
  WHERE is_active=TRUE AND blog_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS editorial_html_architecture_blog_history_idx
  ON editorial_html_architecture_versions(user_id,blog_id,version_no DESC);

DROP INDEX IF EXISTS editorial_asset_library_one_active_per_user;
CREATE UNIQUE INDEX IF NOT EXISTS editorial_asset_library_one_active_per_blog
  ON editorial_asset_library_versions(user_id,blog_id)
  WHERE is_active=TRUE AND blog_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS editorial_asset_library_blog_history_idx
  ON editorial_asset_library_versions(user_id,blog_id,version_no DESC);
