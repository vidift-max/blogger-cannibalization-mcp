-- Persist per-URL Search Console inspection failures so diagnostics survive reloads.
ALTER TABLE search_console_inspections
  ADD COLUMN IF NOT EXISTS inspection_error TEXT;
