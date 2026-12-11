-- Store where optional per-article/page CSS is inserted in the exported HTML.
-- Shared global CSS remains a single theme-level installation and is not duplicated.
ALTER TABLE editorial_drafts
  ADD COLUMN IF NOT EXISTS custom_css_position TEXT NOT NULL DEFAULT 'final'
  CHECK (custom_css_position IN ('start', 'below_hero', 'final'));
