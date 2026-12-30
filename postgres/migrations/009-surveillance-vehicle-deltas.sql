ALTER TABLE surveillance_observations
  ADD COLUMN IF NOT EXISTS new_vehicle_count INTEGER NOT NULL DEFAULT 0
    CHECK (new_vehicle_count >= 0),
  ADD COLUMN IF NOT EXISTS new_vehicle_types JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_surveillance_observations_new_vehicles
  ON surveillance_observations (captured_at DESC)
  WHERE new_vehicle_count > 0;
