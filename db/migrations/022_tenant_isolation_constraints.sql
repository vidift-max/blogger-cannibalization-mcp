-- Tenant isolation hardening.
-- Add database-enforced ownership to relationships that previously checked only
-- a numeric record ID. This migration fails closed if existing rows cross owners.
-- It never rewrites ownership or deletes content.

CREATE UNIQUE INDEX IF NOT EXISTS blogs_id_user_uidx
  ON blogs(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS posts_id_user_uidx
  ON posts(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pages_id_user_uidx
  ON pages(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS analysis_runs_id_user_uidx
  ON analysis_runs(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS post_backups_id_user_post_uidx
  ON post_backups(id,user_id,post_id);
CREATE UNIQUE INDEX IF NOT EXISTS page_backups_id_user_page_uidx
  ON page_backups(id,user_id,page_id);
CREATE UNIQUE INDEX IF NOT EXISTS correction_batches_id_user_uidx
  ON correction_batches(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pagespeed_batches_id_user_uidx
  ON pagespeed_batches(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_drafts_id_user_uidx
  ON editorial_drafts(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_asset_versions_id_user_uidx
  ON editorial_asset_library_versions(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS editorial_architecture_versions_id_user_uidx
  ON editorial_html_architecture_versions(id,user_id);
CREATE UNIQUE INDEX IF NOT EXISTS pagespeed_reports_id_user_uidx
  ON pagespeed_reports(id,user_id);


-- correction_batch_items historically had no owner column. Derive it only
-- from its parent batch, then reject any item whose post/proposal belongs elsewhere.
ALTER TABLE correction_batch_items
  ADD COLUMN IF NOT EXISTS user_id BIGINT;

UPDATE correction_batch_items i
SET user_id=b.user_id
FROM correction_batches b
WHERE b.id=i.batch_id AND i.user_id IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM correction_batch_items i
    LEFT JOIN correction_batches b ON b.id=i.batch_id
    LEFT JOIN posts p ON p.id=i.post_id
    LEFT JOIN post_backups pb ON pb.id=i.proposal_id
    WHERE i.user_id IS NULL
       OR b.id IS NULL
       OR p.id IS NULL
       OR i.user_id IS DISTINCT FROM b.user_id
       OR i.user_id IS DISTINCT FROM p.user_id
       OR (i.proposal_id IS NOT NULL AND (
            pb.id IS NULL OR i.user_id IS DISTINCT FROM pb.user_id
            OR i.post_id IS DISTINCT FROM pb.post_id
       ))
  ) THEN
    RAISE EXCEPTION 'tenant_isolation_migration_blocked: correction_batch_items contains orphaned or cross-tenant relationships';
  END IF;
END $$;

ALTER TABLE correction_batch_items
  ALTER COLUMN user_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_reports_blog_owner_fk' AND conrelid='pagespeed_reports'::regclass) THEN
    ALTER TABLE pagespeed_reports ADD CONSTRAINT pagespeed_reports_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='search_console_inspections_blog_owner_fk' AND conrelid='search_console_inspections'::regclass) THEN
    ALTER TABLE search_console_inspections ADD CONSTRAINT search_console_inspections_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='search_console_redirects_blog_owner_fk' AND conrelid='search_console_redirect_diagnostics'::regclass) THEN
    ALTER TABLE search_console_redirect_diagnostics ADD CONSTRAINT search_console_redirects_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='on_page_audit_runs_blog_owner_fk' AND conrelid='on_page_audit_runs'::regclass) THEN
    ALTER TABLE on_page_audit_runs ADD CONSTRAINT on_page_audit_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='indexing_recovery_settings_blog_owner_fk' AND conrelid='indexing_recovery_settings'::regclass) THEN
    ALTER TABLE indexing_recovery_settings ADD CONSTRAINT indexing_recovery_settings_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sync_runs_blog_owner_fk' AND conrelid='sync_runs'::regclass) THEN
    ALTER TABLE sync_runs ADD CONSTRAINT sync_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE SET NULL (blog_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_items_report_owner_fk' AND conrelid='pagespeed_batch_items'::regclass) THEN
    ALTER TABLE pagespeed_batch_items ADD CONSTRAINT pagespeed_items_report_owner_fk
      FOREIGN KEY(report_id,user_id) REFERENCES pagespeed_reports(id,user_id)
      ON DELETE SET NULL (report_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='posts_blog_owner_fk' AND conrelid='posts'::regclass) THEN
    ALTER TABLE posts ADD CONSTRAINT posts_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pages_blog_owner_fk' AND conrelid='pages'::regclass) THEN
    ALTER TABLE pages ADD CONSTRAINT pages_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='analysis_runs_blog_owner_fk' AND conrelid='analysis_runs'::regclass) THEN
    ALTER TABLE analysis_runs ADD CONSTRAINT analysis_runs_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='post_backups_post_owner_fk' AND conrelid='post_backups'::regclass) THEN
    ALTER TABLE post_backups ADD CONSTRAINT post_backups_post_owner_fk
      FOREIGN KEY(post_id,user_id) REFERENCES posts(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='page_backups_page_owner_fk' AND conrelid='page_backups'::regclass) THEN
    ALTER TABLE page_backups ADD CONSTRAINT page_backups_page_owner_fk
      FOREIGN KEY(page_id,user_id) REFERENCES pages(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_batches_blog_owner_fk' AND conrelid='correction_batches'::regclass) THEN
    ALTER TABLE correction_batches ADD CONSTRAINT correction_batches_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_items_batch_owner_fk' AND conrelid='correction_batch_items'::regclass) THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_items_batch_owner_fk
      FOREIGN KEY(batch_id,user_id) REFERENCES correction_batches(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_items_post_owner_fk' AND conrelid='correction_batch_items'::regclass) THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_items_post_owner_fk
      FOREIGN KEY(post_id,user_id) REFERENCES posts(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='correction_items_proposal_owner_fk' AND conrelid='correction_batch_items'::regclass) THEN
    ALTER TABLE correction_batch_items ADD CONSTRAINT correction_items_proposal_owner_fk
      FOREIGN KEY(proposal_id,user_id,post_id) REFERENCES post_backups(id,user_id,post_id)
      ON DELETE SET NULL (proposal_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_batches_blog_owner_fk' AND conrelid='pagespeed_batches'::regclass) THEN
    ALTER TABLE pagespeed_batches ADD CONSTRAINT pagespeed_batches_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='pagespeed_items_batch_owner_fk' AND conrelid='pagespeed_batch_items'::regclass) THEN
    ALTER TABLE pagespeed_batch_items ADD CONSTRAINT pagespeed_items_batch_owner_fk
      FOREIGN KEY(batch_id,user_id) REFERENCES pagespeed_batches(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_blog_owner_fk' AND conrelid='editorial_drafts'::regclass) THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_blog_owner_fk
      FOREIGN KEY(blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE RESTRICT NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_asset_owner_fk' AND conrelid='editorial_drafts'::regclass) THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_asset_owner_fk
      FOREIGN KEY(asset_library_version_id,user_id)
      REFERENCES editorial_asset_library_versions(id,user_id) ON DELETE SET NULL (asset_library_version_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_drafts_architecture_owner_fk' AND conrelid='editorial_drafts'::regclass) THEN
    ALTER TABLE editorial_drafts ADD CONSTRAINT editorial_drafts_architecture_owner_fk
      FOREIGN KEY(html_architecture_version_id,user_id)
      REFERENCES editorial_html_architecture_versions(id,user_id) ON DELETE SET NULL (html_architecture_version_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='editorial_draft_versions_owner_fk' AND conrelid='editorial_draft_versions'::regclass) THEN
    ALTER TABLE editorial_draft_versions ADD CONSTRAINT editorial_draft_versions_owner_fk
      FOREIGN KEY(draft_id,user_id) REFERENCES editorial_drafts(id,user_id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

ALTER TABLE pagespeed_reports VALIDATE CONSTRAINT pagespeed_reports_blog_owner_fk;
ALTER TABLE search_console_inspections VALIDATE CONSTRAINT search_console_inspections_blog_owner_fk;
ALTER TABLE search_console_redirect_diagnostics VALIDATE CONSTRAINT search_console_redirects_blog_owner_fk;
ALTER TABLE on_page_audit_runs VALIDATE CONSTRAINT on_page_audit_runs_blog_owner_fk;
ALTER TABLE indexing_recovery_settings VALIDATE CONSTRAINT indexing_recovery_settings_blog_owner_fk;
ALTER TABLE sync_runs VALIDATE CONSTRAINT sync_runs_blog_owner_fk;
ALTER TABLE pagespeed_batch_items VALIDATE CONSTRAINT pagespeed_items_report_owner_fk;
ALTER TABLE posts VALIDATE CONSTRAINT posts_blog_owner_fk;
ALTER TABLE pages VALIDATE CONSTRAINT pages_blog_owner_fk;
ALTER TABLE analysis_runs VALIDATE CONSTRAINT analysis_runs_blog_owner_fk;
ALTER TABLE post_backups VALIDATE CONSTRAINT post_backups_post_owner_fk;
ALTER TABLE page_backups VALIDATE CONSTRAINT page_backups_page_owner_fk;
ALTER TABLE correction_batches VALIDATE CONSTRAINT correction_batches_blog_owner_fk;
ALTER TABLE correction_batch_items VALIDATE CONSTRAINT correction_items_batch_owner_fk;
ALTER TABLE correction_batch_items VALIDATE CONSTRAINT correction_items_post_owner_fk;
ALTER TABLE correction_batch_items VALIDATE CONSTRAINT correction_items_proposal_owner_fk;
ALTER TABLE pagespeed_batches VALIDATE CONSTRAINT pagespeed_batches_blog_owner_fk;
ALTER TABLE pagespeed_batch_items VALIDATE CONSTRAINT pagespeed_items_batch_owner_fk;
ALTER TABLE editorial_drafts VALIDATE CONSTRAINT editorial_drafts_blog_owner_fk;
ALTER TABLE editorial_drafts VALIDATE CONSTRAINT editorial_drafts_asset_owner_fk;
ALTER TABLE editorial_drafts VALIDATE CONSTRAINT editorial_drafts_architecture_owner_fk;
ALTER TABLE editorial_draft_versions VALIDATE CONSTRAINT editorial_draft_versions_owner_fk;

CREATE INDEX IF NOT EXISTS correction_batch_items_user_batch_idx
  ON correction_batch_items(user_id,batch_id);
