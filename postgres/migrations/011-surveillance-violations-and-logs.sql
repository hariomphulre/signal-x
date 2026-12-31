-- Extend surveillance observations with detected violation counts and speed distribution
ALTER TABLE surveillance_observations
  ADD COLUMN IF NOT EXISTS helmetless_count INTEGER NOT NULL DEFAULT 0 CHECK (helmetless_count >= 0),
  ADD COLUMN IF NOT EXISTS red_light_count INTEGER NOT NULL DEFAULT 0 CHECK (red_light_count >= 0),
  ADD COLUMN IF NOT EXISTS overspeed_count INTEGER NOT NULL DEFAULT 0 CHECK (overspeed_count >= 0),
  ADD COLUMN IF NOT EXISTS speed_buckets JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS avg_speed NUMERIC(6,2);

CREATE INDEX IF NOT EXISTS idx_surveillance_observations_violations
  ON surveillance_observations (signal_code, captured_at DESC)
  WHERE helmetless_count > 0 OR red_light_count > 0 OR overspeed_count > 0;
