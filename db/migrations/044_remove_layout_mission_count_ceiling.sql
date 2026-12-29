-- Layout XMLs can contain more than 30 mission groups.
-- Preserve the non-negative invariant without imposing a fixed mission-count ceiling.
ALTER TABLE guided_layout_capture_run_progress
  DROP CONSTRAINT IF EXISTS guided_layout_capture_run_progress_next_index_check;
ALTER TABLE guided_layout_capture_run_progress
  ADD CONSTRAINT guided_layout_capture_run_progress_next_index_check CHECK (next_index >= 0);
