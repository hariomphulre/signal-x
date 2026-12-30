ALTER TABLE surveillance_observations
  ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30);

ALTER TABLE vehicle_logs
  ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30);

ALTER TABLE accidents
  ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30);

CREATE INDEX IF NOT EXISTS idx_surveillance_observations_signal_captured
  ON surveillance_observations (signal_code, captured_at DESC);

CREATE INDEX IF NOT EXISTS idx_vehicle_logs_signal_detected
  ON vehicle_logs (signal_code, detected_at DESC);

CREATE INDEX IF NOT EXISTS idx_accidents_signal_occurred
  ON accidents (signal_code, occurred_at DESC);
