-- Enforce 10-character uppercase alphanumeric Challan IDs (challan_number)

-- Backfill any existing challan_number that is not already 10 uppercase alphanumeric chars
UPDATE vehicle_challan_details
SET challan_number = 'CH26' || UPPER(SUBSTRING(MD5(challan_id::text || ':' || COALESCE(challan_number, '')), 1, 6))
WHERE challan_number !~ '^[A-Z0-9]{10}$';

ALTER TABLE vehicle_challan_details
  ALTER COLUMN challan_number TYPE VARCHAR(10);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_vehicle_challan_number_format'
  ) THEN
    ALTER TABLE vehicle_challan_details
      ADD CONSTRAINT chk_vehicle_challan_number_format
      CHECK (challan_number ~ '^[A-Z0-9]{10}$');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_challans_challan_number
  ON vehicle_challan_details(challan_number);
