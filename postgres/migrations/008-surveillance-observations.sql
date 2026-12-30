CREATE TABLE IF NOT EXISTS surveillance_observations (
  observation_id BIGSERIAL PRIMARY KEY,
  event_id VARCHAR(120) NOT NULL UNIQUE,
  run_id VARCHAR(80) NOT NULL,
  lane SMALLINT NOT NULL CHECK (lane BETWEEN 1 AND 4),
  captured_at TIMESTAMPTZ NOT NULL,
  vehicle_count INTEGER NOT NULL DEFAULT 0 CHECK (vehicle_count >= 0),
  vehicle_types JSONB NOT NULL DEFAULT '{}'::jsonb,
  accident_count INTEGER NOT NULL DEFAULT 0 CHECK (accident_count >= 0),
  accident_confidence NUMERIC(5,4) NOT NULL DEFAULT 0,
  ambulance_count INTEGER NOT NULL DEFAULT 0 CHECK (ambulance_count >= 0),
  ambulance_confidence NUMERIC(5,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_surveillance_observations_captured
  ON surveillance_observations (captured_at DESC);

CREATE INDEX IF NOT EXISTS idx_surveillance_observations_run_lane
  ON surveillance_observations (run_id, lane, captured_at DESC);

ALTER TABLE accidents
  ADD COLUMN IF NOT EXISTS source_run_id VARCHAR(80),
  ADD COLUMN IF NOT EXISTS camera_lane SMALLINT,
  ADD COLUMN IF NOT EXISTS last_detected_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_accidents_surveillance_source
  ON accidents (source_run_id, camera_lane, last_detected_at DESC)
  WHERE source_run_id IS NOT NULL;
