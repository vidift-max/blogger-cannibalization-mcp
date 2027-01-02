-- Allow complementary Layout captures beyond six images per mission.
-- The authenticated upload route continues enforcing per-blog and per-account storage quotas.
ALTER TABLE guided_layout_captures
  DROP CONSTRAINT IF EXISTS guided_layout_captures_capture_order_check;
ALTER TABLE guided_layout_captures
  ADD CONSTRAINT guided_layout_captures_capture_order_check CHECK (capture_order > 0);

ALTER TABLE guided_layout_capture_reservations
  DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_capture_order_check;
ALTER TABLE guided_layout_capture_reservations
  ADD CONSTRAINT guided_layout_capture_reservations_capture_order_check CHECK (capture_order > 0);
