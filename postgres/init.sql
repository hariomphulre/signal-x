-- Smart Traffic System — schema (runs once on fresh Postgres volume)

CREATE TABLE IF NOT EXISTS vehicle_rc_details (
  registration_number VARCHAR(20) PRIMARY KEY,
  owner_name          VARCHAR(100),
  vehicle_type        VARCHAR(30) CHECK (vehicle_type IN ('Car','Bike','Truck','Bus','Auto')),
  make                VARCHAR(50),
  model               VARCHAR(50),
  year                INT,
  color               VARCHAR(30),
  fuel_type           VARCHAR(30),
  chassis_number      VARCHAR(50) UNIQUE,
  engine_number       VARCHAR(50) UNIQUE,
  rc_status           VARCHAR(20) CHECK (rc_status IN ('Active','Suspended','Expired')) DEFAULT 'Active',
  registered_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vehicle_logs (
  log_id          SERIAL PRIMARY KEY,
  license_no      VARCHAR(20),
  vehicle_type    VARCHAR(30) CHECK (vehicle_type IN ('Car','Bike','Truck','Bus','Auto')),
  location        VARCHAR(150),
  speed           NUMERIC(6,2),
  helmet_status   BOOLEAN,
  red_light_cross BOOLEAN DEFAULT FALSE,
  tripling        BOOLEAN DEFAULT FALSE,
  signal_code     VARCHAR(30),
  detected_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vehicle_challan_details (
  challan_id          SERIAL PRIMARY KEY,
  registration_number VARCHAR(20) REFERENCES vehicle_rc_details(registration_number) ON DELETE CASCADE,
  challan_number      VARCHAR(10) UNIQUE NOT NULL CHECK (challan_number ~ '^[A-Z0-9]{10}$'),
  log_id              INT REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
  violation_type      VARCHAR(60) CHECK (violation_type IN (
    'No Helmet','Triple Riding','Red Light Violation','Over Speeding'
  )),
  violation_description TEXT,
  fine_amount         NUMERIC(10,2) NOT NULL DEFAULT 0,
  penalty_amount      NUMERIC(10,2) DEFAULT 0,
  penalty_points      INT DEFAULT 0,
  challan_status      VARCHAR(20) CHECK (challan_status IN ('pending','received','rejected')) DEFAULT 'pending',
  location            VARCHAR(150),
  signal_code         VARCHAR(30),
  officer_name        VARCHAR(100),
  captured_speed      NUMERIC(6,2),
  vehicle_image_path  VARCHAR(300),
  license_plate_path  VARCHAR(300),
  rejection_reason    TEXT,
  issue_date          DATE DEFAULT CURRENT_DATE,
  due_date            DATE,
  payment_date        TIMESTAMP,
  payment_mode        VARCHAR(50),
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS accidents (
  accident_id           VARCHAR(50) PRIMARY KEY,
  first_detected_frame  INT,
  total_frames          INT,
  confidence            NUMERIC(5,4),
  status                VARCHAR(20),
  total_vehicles        INT,
  location              VARCHAR(150),
  description           TEXT,
  severity              VARCHAR(10) CHECK (severity IN ('low','medium','high')) DEFAULT 'low',
  has_recording         BOOLEAN DEFAULT FALSE,
  occurred_at           TIMESTAMP,
  completed_at          TIMESTAMP,
  source_run_id         VARCHAR(80),
  camera_lane           SMALLINT,
  last_detected_at      TIMESTAMPTZ,
  signal_code           VARCHAR(30),
  created_at            TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS surveillance_observations (
  observation_id BIGSERIAL PRIMARY KEY,
  event_id VARCHAR(120) NOT NULL UNIQUE,
  run_id VARCHAR(80) NOT NULL,
  lane SMALLINT NOT NULL CHECK (lane BETWEEN 1 AND 4),
  signal_code VARCHAR(30),
  captured_at TIMESTAMPTZ NOT NULL,
  vehicle_count INTEGER NOT NULL DEFAULT 0 CHECK (vehicle_count >= 0),
  vehicle_types JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_vehicle_count INTEGER NOT NULL DEFAULT 0 CHECK (new_vehicle_count >= 0),
  new_vehicle_types JSONB NOT NULL DEFAULT '{}'::jsonb,
  helmetless_count INTEGER NOT NULL DEFAULT 0 CHECK (helmetless_count >= 0),
  red_light_count INTEGER NOT NULL DEFAULT 0 CHECK (red_light_count >= 0),
  overspeed_count INTEGER NOT NULL DEFAULT 0 CHECK (overspeed_count >= 0),
  speed_buckets JSONB NOT NULL DEFAULT '{}'::jsonb,
  avg_speed NUMERIC(6,2),
  accident_count INTEGER NOT NULL DEFAULT 0 CHECK (accident_count >= 0),
  accident_confidence NUMERIC(5,4) NOT NULL DEFAULT 0,
  ambulance_count INTEGER NOT NULL DEFAULT 0 CHECK (ambulance_count >= 0),
  ambulance_confidence NUMERIC(5,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS accident_vehicles (
  id           SERIAL PRIMARY KEY,
  accident_id  VARCHAR(50) REFERENCES accidents(accident_id) ON DELETE CASCADE,
  license_no   VARCHAR(20),
  vehicle_type VARCHAR(30),
  speed        NUMERIC(6,2)
);

CREATE TABLE IF NOT EXISTS vehicle_images (
  image_id           SERIAL PRIMARY KEY,
  log_id             INT REFERENCES vehicle_logs(log_id) ON DELETE CASCADE,
  license_no         VARCHAR(20),
  vehicle_type       VARCHAR(30),
  image_path         VARCHAR(300),
  license_plate_path VARCHAR(300),
  captured_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS accident_media (
  media_id    SERIAL PRIMARY KEY,
  accident_id VARCHAR(50) REFERENCES accidents(accident_id) ON DELETE CASCADE,
  location    VARCHAR(150),
  media_type  VARCHAR(10) CHECK (media_type IN ('image','video')) DEFAULT 'image',
  file_path   VARCHAR(300),
  duration    VARCHAR(20),
  severity    VARCHAR(10) CHECK (severity IN ('low','medium','high')) DEFAULT 'low',
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_vehicle_logs_detected_at ON vehicle_logs(detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_vehicle_logs_signal_detected ON vehicle_logs(signal_code, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_vehicle_logs_location ON vehicle_logs(location);
CREATE INDEX IF NOT EXISTS idx_vehicle_logs_license_no ON vehicle_logs(license_no);
CREATE INDEX IF NOT EXISTS idx_vehicle_logs_vehicle_type ON vehicle_logs(vehicle_type);
CREATE INDEX IF NOT EXISTS idx_accidents_occurred_at ON accidents(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_accidents_signal_occurred ON accidents(signal_code, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_surveillance_observations_signal_captured
  ON surveillance_observations(signal_code, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_accidents_severity ON accidents(severity);
CREATE INDEX IF NOT EXISTS idx_challans_created_at ON vehicle_challan_details(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_challans_status ON vehicle_challan_details(challan_status);
CREATE INDEX IF NOT EXISTS idx_challans_reg_no ON vehicle_challan_details(registration_number);
CREATE INDEX IF NOT EXISTS idx_challans_due_date ON vehicle_challan_details(due_date);
CREATE INDEX IF NOT EXISTS idx_challans_signal_code ON vehicle_challan_details(signal_code);
CREATE INDEX IF NOT EXISTS idx_challans_violation_type ON vehicle_challan_details(violation_type);
CREATE INDEX IF NOT EXISTS idx_challans_challan_number ON vehicle_challan_details(challan_number);

-- IAM tables
CREATE TABLE IF NOT EXISTS users (
  id             VARCHAR(50)  PRIMARY KEY,
  username       VARCHAR(100) UNIQUE NOT NULL,
  role           VARCHAR(100) DEFAULT 'User',
  roles          TEXT[]       NOT NULL DEFAULT ARRAY['User']::TEXT[],
  country        VARCHAR(50)  NOT NULL DEFAULT 'India',
  location_scope VARCHAR(20)  NOT NULL DEFAULT 'national'
                   CHECK (location_scope IN ('national', 'state', 'city', 'square')),
  state          VARCHAR(100),
  city           VARCHAR(100),
  area           VARCHAR(100),
  square_id      VARCHAR(50),
  location_path  TEXT         NOT NULL DEFAULT 'India',
  created_at     TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS passkeys (
  id            SERIAL       PRIMARY KEY,
  user_id       VARCHAR(50)  REFERENCES users(id) ON DELETE CASCADE,
  credential_id TEXT         UNIQUE NOT NULL,
  public_key    TEXT         NOT NULL,
  counter       BIGINT       DEFAULT 0,
  transports    TEXT[],
  device_name   VARCHAR(100) DEFAULT 'Passkey',
  device_binding_id VARCHAR(64),
  aaguid        VARCHAR(36),
  created_at    TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_sessions (
  session_id    VARCHAR(64)  PRIMARY KEY,
  user_id       VARCHAR(50)  REFERENCES users(id) ON DELETE CASCADE,
  username      VARCHAR(100) NOT NULL,
  passkey_label VARCHAR(100),
  ip_address    VARCHAR(45),
  location      VARCHAR(150),
  login_at      TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP,
  expires_at    TIMESTAMPTZ  NOT NULL,
  is_active     BOOLEAN      DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS iam_roles (
  id             VARCHAR(50)  PRIMARY KEY,
  title          VARCHAR(100) UNIQUE NOT NULL,
  description    TEXT         DEFAULT '',
  services       TEXT[]       DEFAULT '{}',
  role_type      VARCHAR(20)  NOT NULL DEFAULT 'custom'
                   CHECK (role_type IN ('predefined', 'custom')),
  country        VARCHAR(100) NOT NULL DEFAULT 'India',
  location_scope VARCHAR(20)  NOT NULL DEFAULT 'national'
                   CHECK (location_scope IN ('national', 'state', 'city', 'square')),
  state          VARCHAR(100),
  city           VARCHAR(100),
  area           VARCHAR(100),
  square_id      VARCHAR(100),
  location_path  TEXT         NOT NULL DEFAULT 'India',
  created_at     TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMPTZ  DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_passkeys_user_id ON passkeys(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_active
  ON user_sessions(is_active, expires_at DESC) WHERE is_active = TRUE;

-- Audit trail for user-initiated edits
CREATE TABLE IF NOT EXISTS audit_logs (
  id              VARCHAR(50)  PRIMARY KEY,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id         VARCHAR(50),
  username        VARCHAR(100) NOT NULL,
  roles           TEXT[]       NOT NULL DEFAULT '{}',
  origin          TEXT         NOT NULL DEFAULT '',
  action          VARCHAR(40)  NOT NULL,
  resource_type   VARCHAR(40)  NOT NULL,
  resource_id     VARCHAR(100),
  resource_label  VARCHAR(200),
  changes         JSONB        NOT NULL DEFAULT '[]'::jsonb,
  ip_address      VARCHAR(45)
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_username ON audit_logs(username);
CREATE INDEX IF NOT EXISTS idx_audit_logs_origin ON audit_logs(origin);
CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id);
