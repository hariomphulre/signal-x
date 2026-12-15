import pool from '../config/db';

const migrate = async (): Promise<void> => {
  const client = await pool.connect();
  try {
    console.log('🚀 Running migrations...\n');

    // ── 1. vehicle_rc_details ─────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS vehicle_rc_details (
        registration_number VARCHAR(20)  PRIMARY KEY,
        owner_name          VARCHAR(100),
        vehicle_type        VARCHAR(30)  CHECK (vehicle_type IN ('Car','Bike','Truck','Bus','Auto')),
        make                VARCHAR(50),
        model               VARCHAR(50),
        year                INT,
        color               VARCHAR(30),
        fuel_type           VARCHAR(30),
        chassis_number      VARCHAR(50)  UNIQUE,
        engine_number       VARCHAR(50)  UNIQUE,
        rc_status           VARCHAR(20)  CHECK (rc_status IN ('Active','Suspended','Expired')) DEFAULT 'Active',
        registered_at       TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('[1/7] vehicle_rc_details');

    // ── 2. vehicle_logs ───────────────────────────────────────────────────────
    // helmet_status = NULL for non-bikes  →  API returns "N/A"
    await client.query(`
      CREATE TABLE IF NOT EXISTS vehicle_logs (
        log_id          SERIAL    PRIMARY KEY,
        license_no      VARCHAR(20),
        vehicle_type    VARCHAR(30) CHECK (vehicle_type IN ('Car','Bike','Truck','Bus','Auto')),
        location        VARCHAR(150),
        speed           NUMERIC(6,2),
        helmet_status   BOOLEAN,
        red_light_cross BOOLEAN   DEFAULT FALSE,
        tripling        BOOLEAN   DEFAULT FALSE,
        detected_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log(' [2/7] vehicle_logs');

    // ── 3. vehicle_challan_details ────────────────────────────────────────────
    // status: pending / received / rejected  (as per API docs)
    // violation_type: 4 fixed values only
    await client.query(`
      CREATE TABLE IF NOT EXISTS vehicle_challan_details (
        challan_id          SERIAL     PRIMARY KEY,
        registration_number VARCHAR(20) REFERENCES vehicle_rc_details(registration_number) ON DELETE CASCADE,
        challan_number      VARCHAR(10) UNIQUE NOT NULL CHECK (challan_number ~ '^[A-Z0-9]{10}$'),
        log_id              INT        REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
        violation_type      VARCHAR(60) CHECK (violation_type IN (
                              'No Helmet','Triple Riding','Red Light Violation','Over Speeding'
                            )),
        violation_description TEXT,
        fine_amount         NUMERIC(10,2) NOT NULL DEFAULT 0,
        penalty_amount      NUMERIC(10,2) DEFAULT 0,
        penalty_points      INT           DEFAULT 0,
        challan_status      VARCHAR(20)   CHECK (challan_status IN ('pending','received','rejected')) DEFAULT 'pending',
        location            VARCHAR(150),
        signal_code         VARCHAR(30),
        officer_name        VARCHAR(100),
        captured_speed      NUMERIC(6,2),
        vehicle_image_path  VARCHAR(300),
        license_plate_path  VARCHAR(300),
        rejection_reason    TEXT,
        issue_date          DATE          DEFAULT CURRENT_DATE,
        due_date            DATE,
        payment_date        TIMESTAMP,
        payment_mode        VARCHAR(50),
        created_at          TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
        updated_at          TIMESTAMP     DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.query(`
      ALTER TABLE vehicle_challan_details
        ADD COLUMN IF NOT EXISTS log_id INT REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30),
        ADD COLUMN IF NOT EXISTS captured_speed NUMERIC(6,2),
        ADD COLUMN IF NOT EXISTS vehicle_image_path VARCHAR(300),
        ADD COLUMN IF NOT EXISTS license_plate_path VARCHAR(300),
        ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
    `).catch(() => undefined);
    console.log(' [3/7] vehicle_challan_details');

    // ── 4. accidents ──────────────────────────────────────────────────────────
    // Drop old accidents table if it exists (for schema updates)
    await client.query(`
      DROP TABLE IF EXISTS accident_media CASCADE;
      DROP TABLE IF EXISTS accident_vehicles CASCADE;
      DROP TABLE IF EXISTS accidents CASCADE;
    `);

    await client.query(`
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
        has_recording         BOOLEAN   DEFAULT FALSE,
        occurred_at           TIMESTAMP,
        completed_at          TIMESTAMP,
        created_at            TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log(' [4/7] accidents');

    // ── 5. accident_vehicles ──────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS accident_vehicles (
        id           SERIAL   PRIMARY KEY,
        accident_id  VARCHAR(50) REFERENCES accidents(accident_id) ON DELETE CASCADE,
        license_no   VARCHAR(20),
        vehicle_type VARCHAR(30),
        speed        NUMERIC(6,2)
      );
    `);
    console.log(' [5/7] accident_vehicles');

    // ── 6. vehicle_images ─────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS vehicle_images (
        image_id           SERIAL    PRIMARY KEY,
        log_id             INT       REFERENCES vehicle_logs(log_id) ON DELETE CASCADE,
        license_no         VARCHAR(20),
        vehicle_type       VARCHAR(30),
        image_path         VARCHAR(300),
        license_plate_path VARCHAR(300),
        captured_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log(' [6/7] vehicle_images');

    // ── 7. accident_media ─────────────────────────────────────────────────────
    await client.query(`
      CREATE TABLE IF NOT EXISTS accident_media (
        media_id    SERIAL    PRIMARY KEY,
        accident_id VARCHAR(50) REFERENCES accidents(accident_id) ON DELETE CASCADE,
        location    VARCHAR(150),
        media_type  VARCHAR(10) CHECK (media_type IN ('image','video')) DEFAULT 'image',
        file_path   VARCHAR(300),
        duration    VARCHAR(20),
        severity    VARCHAR(10) CHECK (severity IN ('low','medium','high')) DEFAULT 'low',
        recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log(' [7/7] accident_media');

    // ── 8. IAM: users ─────────────────────────────────────────────────────────
    await client.query(`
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
    `);
    console.log(' [8/10] users');

    // Evolve existing users table (idempotent)
    await client.query(`ALTER TABLE users DROP COLUMN IF EXISTS password_hash`).catch(() => undefined);
    await client.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`).catch(() => undefined);
    await client.query(`ALTER TABLE users ALTER COLUMN role TYPE VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE users ALTER COLUMN role SET DEFAULT 'User'`).catch(() => undefined);
    await client.query(`UPDATE users SET role = 'Admin' WHERE lower(role) = 'admin'`).catch(() => undefined);
    await client.query(`UPDATE users SET role = 'Operator' WHERE lower(role) = 'operator'`).catch(() => undefined);
    await client.query(`UPDATE users SET role = 'User' WHERE lower(role) = 'user'`).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS country VARCHAR(50) NOT NULL DEFAULT 'India'`).catch(() => undefined);
    await client.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS location_scope VARCHAR(20) NOT NULL DEFAULT 'national'
    `).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS state VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS city VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS area VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS square_id VARCHAR(50)`).catch(() => undefined);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS location_path TEXT`).catch(() => undefined);
    await client.query(`
      UPDATE users SET location_path = 'India', country = COALESCE(country, 'India'),
                      location_scope = COALESCE(location_scope, 'national')
      WHERE location_path IS NULL OR location_path = ''
    `).catch(() => undefined);
    await client.query(`
      ALTER TABLE users ALTER COLUMN location_path SET DEFAULT 'India'
    `).catch(() => undefined);
    await client.query(`
      ALTER TABLE users ALTER COLUMN location_path SET NOT NULL
    `).catch(() => undefined);

    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS roles TEXT[]`).catch(() => undefined);
    await client.query(`
      UPDATE users
      SET roles = ARRAY[COALESCE(NULLIF(role, ''), 'User')]::TEXT[]
      WHERE roles IS NULL OR cardinality(roles) = 0
    `).catch(() => undefined);
    await client.query(`ALTER TABLE users ALTER COLUMN roles SET DEFAULT ARRAY['User']::TEXT[]`).catch(() => undefined);
    await client.query(`UPDATE users SET roles = ARRAY['User']::TEXT[] WHERE roles IS NULL`).catch(() => undefined);
    await client.query(`ALTER TABLE users ALTER COLUMN roles SET NOT NULL`).catch(() => undefined);
    await client.query(`
      UPDATE users
      SET role = roles[1]
      WHERE roles IS NOT NULL AND cardinality(roles) > 0
        AND (role IS NULL OR role = '' OR role IS DISTINCT FROM roles[1])
    `).catch(() => undefined);

    // Seed guest identity for guest login (no passkey required)
    await client.query(`
      INSERT INTO users (
        id, username, role, roles, country, location_scope,
        state, city, area, square_id, location_path
      ) VALUES (
        'user_guest', 'Guest', 'User', ARRAY['User']::TEXT[],
        'India', 'national', NULL, NULL, NULL, NULL, 'India'
      )
      ON CONFLICT (id) DO NOTHING
    `).catch(() => undefined);
    await client.query(`
      INSERT INTO users (
        id, username, role, roles, country, location_scope,
        state, city, area, square_id, location_path
      ) VALUES (
        'user_guest', 'Guest', 'User', ARRAY['User']::TEXT[],
        'India', 'national', NULL, NULL, NULL, NULL, 'India'
      )
      ON CONFLICT (username) DO NOTHING
    `).catch(() => undefined);

    // ── 9. IAM: passkeys ──────────────────────────────────────────────────────
    await client.query(`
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
    `);
    console.log(' [9/10] passkeys');

    await client.query(`ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS device_binding_id VARCHAR(64)`).catch(() => undefined);
    await client.query(`ALTER TABLE passkeys ADD COLUMN IF NOT EXISTS aaguid VARCHAR(36)`).catch(() => undefined);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_passkeys_device_binding ON passkeys(device_binding_id)`).catch(() => undefined);

    // ── 10. IAM: user_sessions ────────────────────────────────────────────────
    await client.query(`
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
    `);
    console.log(' [10/11] user_sessions');

    // ── 11. IAM: roles ────────────────────────────────────────────────────────
    await client.query(`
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
    `);
    console.log(' [11/12] iam_roles');

    // ── 12. Audit logs ────────────────────────────────────────────────────────
    await client.query(`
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
    `);
    console.log(' [12/12] audit_logs');

    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS country VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS location_scope VARCHAR(20)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS state VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS city VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS area VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS square_id VARCHAR(100)`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ADD COLUMN IF NOT EXISTS location_path TEXT`).catch(() => undefined);

    await client.query(`
      UPDATE iam_roles
      SET country = COALESCE(country, 'India'),
          location_scope = COALESCE(location_scope, 'national'),
          location_path = COALESCE(NULLIF(location_path, ''), 'India')
      WHERE country IS NULL OR location_scope IS NULL OR location_path IS NULL OR location_path = ''
    `).catch(() => undefined);

    await client.query(`
      UPDATE iam_roles
      SET country = 'India',
          location_scope = 'national',
          state = NULL,
          city = NULL,
          area = NULL,
          square_id = NULL,
          location_path = 'India'
      WHERE role_type = 'predefined'
    `).catch(() => undefined);

    await client.query(`ALTER TABLE iam_roles ALTER COLUMN country SET DEFAULT 'India'`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ALTER COLUMN location_scope SET DEFAULT 'national'`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ALTER COLUMN location_path SET DEFAULT 'India'`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ALTER COLUMN country SET NOT NULL`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ALTER COLUMN location_scope SET NOT NULL`).catch(() => undefined);
    await client.query(`ALTER TABLE iam_roles ALTER COLUMN location_path SET NOT NULL`).catch(() => undefined);

    await client.query(`
      INSERT INTO iam_roles (
        id, title, description, services, role_type,
        country, location_scope, state, city, area, square_id, location_path
      ) VALUES
        ('role_admin', 'Admin', 'Full access to all Signal-X services',
          ARRAY['analytics','logs','images','challans','accidents','ambulance','sessions','iam','audit-logs','simulation'],
          'predefined', 'India', 'national', NULL, NULL, NULL, NULL, 'India'),
        ('role_operator', 'Operator', 'Operate traffic monitoring and incident workflows',
          ARRAY['analytics','logs','images','challans','accidents','sessions'],
          'predefined', 'India', 'national', NULL, NULL, NULL, NULL, 'India'),
        ('role_user', 'User', 'Basic read access to core dashboards',
          ARRAY['analytics','logs','sessions'],
          'predefined', 'India', 'national', NULL, NULL, NULL, NULL, 'India')
      ON CONFLICT (title) DO NOTHING
    `).catch(() => undefined);

    await client.query(`
      ALTER TABLE users
        ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'UTC',
        ALTER COLUMN updated_at TYPE TIMESTAMPTZ USING updated_at AT TIME ZONE 'UTC';
    `).catch(() => undefined);
    await client.query(`
      ALTER TABLE passkeys
        ALTER COLUMN created_at TYPE TIMESTAMPTZ USING created_at AT TIME ZONE 'UTC';
    `).catch(() => undefined);
    await client.query(`
      ALTER TABLE user_sessions
        ALTER COLUMN login_at TYPE TIMESTAMPTZ USING login_at AT TIME ZONE 'UTC',
        ALTER COLUMN expires_at TYPE TIMESTAMPTZ USING expires_at AT TIME ZONE 'UTC';
    `).catch(() => undefined);

    // ── INDEXES (Critical for Performance) ─────────────────────────────────────
    console.log('\n📊 Creating indexes...');
    
    // Vehicle Logs - Most queries use detected_at for filtering
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_detected_at 
      ON vehicle_logs(detected_at DESC)`);
    console.log('  ✓ idx_vehicle_logs_detected_at');
    
    // Location-based queries
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_location 
      ON vehicle_logs(location)`);
    console.log('  ✓ idx_vehicle_logs_location');
    
    // License number lookups
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_license_no 
      ON vehicle_logs(license_no)`);
    console.log('  ✓ idx_vehicle_logs_license_no');
    
    // Vehicle type searches
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_vehicle_type 
      ON vehicle_logs(vehicle_type)`);
    console.log('  ✓ idx_vehicle_logs_vehicle_type');
    
    // Composite index for violation detection
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_violations 
      ON vehicle_logs(speed, red_light_cross, helmet_status, tripling)`);
    console.log('  ✓ idx_vehicle_logs_violations');
    
    // Bike-specific violations
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_logs_bike_violations 
      ON vehicle_logs(vehicle_type, helmet_status, tripling) 
      WHERE vehicle_type = 'Bike'`);
    console.log('  ✓ idx_vehicle_logs_bike_violations');

    // Accidents table
    await client.query(`CREATE INDEX IF NOT EXISTS idx_accidents_occurred_at 
      ON accidents(occurred_at DESC)`);
    console.log('  ✓ idx_accidents_occurred_at');
    
    await client.query(`CREATE INDEX IF NOT EXISTS idx_accidents_location 
      ON accidents(location)`);
    console.log('  ✓ idx_accidents_location');
    
    await client.query(`CREATE INDEX IF NOT EXISTS idx_accidents_severity 
      ON accidents(severity)`);
    console.log('  ✓ idx_accidents_severity');

    // Challans table
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_created_at 
      ON vehicle_challan_details(created_at DESC)`);
    console.log('  ✓ idx_challans_created_at');
    
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_status 
      ON vehicle_challan_details(challan_status)`);
    console.log('  ✓ idx_challans_status');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_reg_no
      ON vehicle_challan_details(registration_number)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_due_date
      ON vehicle_challan_details(due_date)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_signal_code
      ON vehicle_challan_details(signal_code)`);
    await client.query(`
      UPDATE vehicle_challan_details
      SET challan_number = 'CH26' || UPPER(SUBSTRING(MD5(challan_id::text || ':' || COALESCE(challan_number, '')), 1, 6))
      WHERE challan_number !~ '^[A-Z0-9]{10}$';
    `).catch(() => undefined);
    await client.query(`
      ALTER TABLE vehicle_challan_details
        ALTER COLUMN challan_number TYPE VARCHAR(10);
    `).catch(() => undefined);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_violation_type
      ON vehicle_challan_details(violation_type)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_challans_challan_number
      ON vehicle_challan_details(challan_number)`);

    // Foreign key indexes (for JOINs)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_vehicle_images_log_id 
      ON vehicle_images(log_id)`);
    console.log('  ✓ idx_vehicle_images_log_id');
    
    await client.query(`CREATE INDEX IF NOT EXISTS idx_accident_vehicles_accident_id 
      ON accident_vehicles(accident_id)`);
    console.log('  ✓ idx_accident_vehicles_accident_id');
    
    await client.query(`CREATE INDEX IF NOT EXISTS idx_accident_media_accident_id 
      ON accident_media(accident_id)`);
    console.log('  ✓ idx_accident_media_accident_id');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
    console.log('  ✓ idx_users_username');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_location_path ON users(location_path)`);
    console.log('  ✓ idx_users_location_path');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_location_scope ON users(location_scope, state, city, square_id)`);
    console.log('  ✓ idx_users_location_scope');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_iam_roles_title ON iam_roles(title)`);
    console.log('  ✓ idx_iam_roles_title');

    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_iam_roles_location_scope ON iam_roles(location_scope, state, city, square_id)`
    );
    console.log('  ✓ idx_iam_roles_location_scope');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_passkeys_user_id ON passkeys(user_id)`);
    console.log('  ✓ idx_passkeys_user_id');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_user_sessions_active
      ON user_sessions(is_active, expires_at DESC) WHERE is_active = TRUE`);
    console.log('  ✓ idx_user_sessions_active');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
      ON audit_logs(created_at DESC)`);
    console.log('  ✓ idx_audit_logs_created_at');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_username ON audit_logs(username)`);
    console.log('  ✓ idx_audit_logs_username');

    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_origin ON audit_logs(origin)`);
    console.log('  ✓ idx_audit_logs_origin');

    await client.query(
      `CREATE INDEX IF NOT EXISTS idx_audit_logs_resource ON audit_logs(resource_type, resource_id)`
    );
    console.log('  ✓ idx_audit_logs_resource');

    console.log('\n🎉 All migrations complete!\n');
  } catch (err) {
    console.error('Migration failed:', (err as Error).message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
};

migrate();