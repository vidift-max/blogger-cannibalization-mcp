-- Enforce tenant ownership at the database boundary for legacy and current
-- user/blog-owned records. Additive and fail-closed: no existing row is reassigned.
-- This migration must be backed up and separately approved before production use.

-- Composite candidate keys used by ownership foreign keys.
CREATE UNIQUE INDEX IF NOT EXISTS posts_id_user_id_tenant_uidx ON posts(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS posts_id_user_blog_tenant_uidx ON posts(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS pages_id_user_id_tenant_uidx ON pages(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pages_id_user_blog_tenant_uidx ON pages(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS post_backups_id_user_post_tenant_uidx ON post_backups(id,user_id,post_id);
CREATE UNIQUE INDEX IF NOT EXISTS page_backups_id_user_page_tenant_uidx ON page_backups(id,user_id,page_id);
CREATE UNIQUE INDEX IF NOT EXISTS correction_batches_id_user_blog_tenant_uidx ON correction_batches(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS correction_batch_items_id_user_blog_tenant_uidx ON correction_batch_items(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_drafts_id_user_tenant_uidx ON editorial_drafts(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_drafts_id_user_blog_tenant_uidx ON editorial_drafts(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_draft_versions_id_user_tenant_uidx ON editorial_draft_versions(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pagespeed_reports_id_user_tenant_uidx ON pagespeed_reports(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pagespeed_batches_id_user_tenant_uidx ON pagespeed_batches(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_html_architecture_id_user_blog_uidx
  ON editorial_html_architecture_versions(id,user_id,blog_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_asset_library_id_user_blog_uidx
  ON editorial_asset_library_versions(id,user_id,blog_id);

-- Legacy correction-batch items did not persist their tenant. Derive it only
-- from the owning batch, then let composite FKs validate the post/proposal.
ALTER TABLE correction_batch_items ADD COLUMN IF NOT EXISTS user_id BIGINT;
ALTER TABLE correction_batch_items ADD COLUMN IF NOT EXISTS blog_id BIGINT;
UPDATE correction_batch_items item
SET user_id=batch.user_id, blog_id=batch.blog_id
FROM correction_batches batch
WHERE batch.id=item.batch_id AND (item.user_id IS NULL OR item.blog_id IS NULL);

DO $preflight$
BEGIN
  IF EXISTS (SELECT 1 FROM correction_batch_items WHERE user_id IS NULL OR blog_id IS NULL) THEN
    RAISE EXCEPTION 'Migration 034 blocked: correction_batch_items contains rows without an owning correction batch';
  END IF;
  IF EXISTS (
    SELECT 1 FROM correction_batch_items item
    JOIN posts post ON post.id=item.post_id
    WHERE post.user_id<>item.user_id OR post.blog_id<>item.blog_id
  ) THEN
    RAISE EXCEPTION 'Migration 034 blocked: correction batch item points to a post owned by another user or Blogger';
  END IF;
  IF EXISTS (
    SELECT 1 FROM correction_batch_items item
    JOIN post_backups proposal ON proposal.id=item.proposal_id
    WHERE item.proposal_id IS NOT NULL
      AND (proposal.user_id<>item.user_id OR proposal.post_id<>item.post_id)
  ) THEN
    RAISE EXCEPTION 'Migration 034 blocked: correction batch item points to a proposal for another owner or post';
  END IF;
END
$preflight$;

ALTER TABLE correction_batch_items ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE correction_batch_items ALTER COLUMN blog_id SET NOT NULL;

CREATE OR REPLACE FUNCTION enforce_correction_batch_item_owner()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE owner_user_id BIGINT; owner_blog_id BIGINT;
BEGIN
  SELECT user_id,blog_id INTO owner_user_id,owner_blog_id
  FROM correction_batches WHERE id=NEW.batch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'correction_batch_not_found' USING ERRCODE='23503';
  END IF;
  NEW.user_id := owner_user_id;
  NEW.blog_id := owner_blog_id;
  RETURN NEW;
END
$function$;

DROP TRIGGER IF EXISTS correction_batch_item_owner_guard ON correction_batch_items;
CREATE TRIGGER correction_batch_item_owner_guard
BEFORE INSERT OR UPDATE OF batch_id,post_id,proposal_id ON correction_batch_items
FOR EACH ROW EXECUTE FUNCTION enforce_correction_batch_item_owner();

DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='posts_blog_owner_fk') THEN
    ALTER TABLE posts ADD CONSTRAINT posts_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pages_blog_owner_fk') THEN
    ALTER TABLE pages ADD CONSTRAINT pages_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='post_backups_post_owner_fk') THEN
    ALTER TABLE post_backups ADD CONSTRAINT post_backups_post_owner_fk
      FOREIGN KEY(post_id,user_id) REFERENCES posts(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='page_backups_page_owner_fk') THEN
    ALTER TABLE page_backups ADD CONSTRAINT page_backups_page_owner_fk
      FOREIGN KEY(page_id,user_id) REFERENCES pages(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='analysis_runs_blog_owner_fk') THEN
    ALTER TABLE analysis_runs ADD CONSTRAINT analysis_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sync_runs_blog_owner_fk') THEN
    ALTER TABLE sync_runs ADD CONSTRAINT sync_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_batches_blog_owner_fk') THEN
    ALTER TABLE correction_batches ADD CONSTRAINT correction_batches_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_batch_items_batch_owner_fk') THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_batch_items_batch_owner_fk
      FOREIGN KEY(batch_id,user_id,blog_id)
      REFERENCES correction_batches(id,user_id,blog_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_batch_items_post_owner_fk') THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_batch_items_post_owner_fk
      FOREIGN KEY(post_id,user_id,blog_id)
      REFERENCES posts(id,user_id,blog_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_batch_items_proposal_owner_fk') THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_batch_items_proposal_owner_fk
      FOREIGN KEY(proposal_id,user_id,post_id)
      REFERENCES post_backups(id,user_id,post_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='indexing_remediation_blog_owner_fk') THEN
    ALTER TABLE indexing_remediation_actions ADD CONSTRAINT indexing_remediation_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ga4_pageview_cache_blog_owner_fk') THEN
    ALTER TABLE ga4_pageview_cache ADD CONSTRAINT ga4_pageview_cache_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='search_console_inspections_blog_owner_fk') THEN
    ALTER TABLE search_console_inspections ADD CONSTRAINT search_console_inspections_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='on_page_audit_runs_blog_owner_fk') THEN
    ALTER TABLE on_page_audit_runs ADD CONSTRAINT on_page_audit_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='search_console_redirect_blog_owner_fk') THEN
    ALTER TABLE search_console_redirect_diagnostics ADD CONSTRAINT search_console_redirect_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='indexing_recovery_settings_blog_owner_fk') THEN
    ALTER TABLE indexing_recovery_settings ADD CONSTRAINT indexing_recovery_settings_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='indexing_recovery_runs_blog_owner_fk') THEN
    ALTER TABLE indexing_recovery_runs ADD CONSTRAINT indexing_recovery_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_reports_blog_owner_fk') THEN
    ALTER TABLE pagespeed_reports ADD CONSTRAINT pagespeed_reports_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_batches_blog_owner_fk') THEN
    ALTER TABLE pagespeed_batches ADD CONSTRAINT pagespeed_batches_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_batch_items_batch_owner_fk') THEN
    ALTER TABLE pagespeed_batch_items ADD CONSTRAINT pagespeed_batch_items_batch_owner_fk
      FOREIGN KEY(batch_id,user_id) REFERENCES pagespeed_batches(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_batch_items_report_owner_fk') THEN
    ALTER TABLE pagespeed_batch_items ADD CONSTRAINT pagespeed_batch_items_report_owner_fk
      FOREIGN KEY(report_id,user_id) REFERENCES pagespeed_reports(id,user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_research_sessions_blog_owner_fk') THEN
    ALTER TABLE editorial_research_sessions ADD CONSTRAINT editorial_research_sessions_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_blog_owner_fk') THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_draft_versions_draft_owner_fk') THEN
    ALTER TABLE editorial_draft_versions ADD CONSTRAINT editorial_draft_versions_draft_owner_fk
      FOREIGN KEY(draft_id,user_id) REFERENCES editorial_drafts(id,user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_asset_library_owner_fk') THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_asset_library_owner_fk
      FOREIGN KEY(asset_library_version_id,user_id,blog_id)
      REFERENCES editorial_asset_library_versions(id,user_id,blog_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_architecture_owner_fk') THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_architecture_owner_fk
      FOREIGN KEY(html_architecture_version_id,user_id,blog_id)
      REFERENCES editorial_html_architecture_versions(id,user_id,blog_id);
  END IF;
END
$constraints$;
