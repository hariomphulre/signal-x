-- Challan enhancements: signal code, captured evidence images, speed, rejection reason, and indexes

ALTER TABLE vehicle_challan_details
  ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30),
  ADD COLUMN IF NOT EXISTS log_id INT REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vehicle_image_path VARCHAR(300),
  ADD COLUMN IF NOT EXISTS license_plate_path VARCHAR(300),
  ADD COLUMN IF NOT EXISTS captured_speed NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_challans_reg_no
  ON vehicle_challan_details(registration_number);

CREATE INDEX IF NOT EXISTS idx_challans_due_date
  ON vehicle_challan_details(due_date);

CREATE INDEX IF NOT EXISTS idx_challans_signal_code
  ON vehicle_challan_details(signal_code);

CREATE INDEX IF NOT EXISTS idx_challans_violation_type
  ON vehicle_challan_details(violation_type);

CREATE INDEX IF NOT EXISTS idx_challans_log_id
  ON vehicle_challan_details(log_id);
