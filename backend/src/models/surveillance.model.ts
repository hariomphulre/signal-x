import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import pool from '../config/db';
import { getRedis } from '../config/redis';

export type SurveillanceObservation = {
  type: 'surveillance.observation';
  eventId: string;
  runId: string;
  partition: number;
  signalCode: string | null;
  capturedAt: number;
  vehicleCount: number;
  vehicleTypes: Record<string, number>;
  newVehicleCount: number;
  newVehicleTypes: Record<string, number>;
  helmetlessCount: number;
  redLightCount: number;
  overspeedCount: number;
  speedBuckets: Record<string, number>;
  avgSpeed: number | null;
  accidentCount: number;
  accidentConfidence: number;
  ambulanceCount: number;
  ambulanceConfidence: number;
};

const VALID_SPEED_BUCKETS = new Set(['0-20', '21-40', '41-60', '61-80', '81-100', '100+']);
const VALID_RC_VEHICLE_TYPES = new Set(['Car', 'Bike', 'Truck', 'Bus', 'Auto']);

const boundedInteger = (value: unknown, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;

const boundedConfidence = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;

const boundedSpeed = (value: unknown): number | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 300) {
    return null;
  }
  return Number(value.toFixed(2));
};

function parseObservation(input: unknown): SurveillanceObservation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Observation body must be an object.');
  }
  const value = input as Record<string, unknown>;
  const eventId = typeof value.eventId === 'string' ? value.eventId.trim() : '';
  const runId = typeof value.runId === 'string' ? value.runId.trim() : '';
  const rawSignalCode = typeof value.signalCode === 'string' ? value.signalCode.trim().toUpperCase() : '';
  const signalCode = rawSignalCode || null;
  const partition = boundedInteger(value.partition, 4);
  const capturedAt = boundedInteger(value.capturedAt, Number.MAX_SAFE_INTEGER);
  const vehicleCount = boundedInteger(value.vehicleCount, 10000);
  const newVehicleCount = boundedInteger(value.newVehicleCount ?? 0, 10000);
  const helmetlessCount = boundedInteger(value.helmetlessCount ?? 0, 1000);
  const redLightCount = boundedInteger(value.redLightCount ?? 0, 1000);
  const overspeedCount = boundedInteger(value.overspeedCount ?? 0, 1000);
  const avgSpeed = boundedSpeed(value.avgSpeed);
  const accidentCount = boundedInteger(value.accidentCount, 1000);
  const accidentConfidence = boundedConfidence(value.accidentConfidence);
  const ambulanceCount = boundedInteger(value.ambulanceCount, 1000);
  const ambulanceConfidence = boundedConfidence(value.ambulanceConfidence);

  if (!eventId || eventId.length > 120 || !runId || runId.length > 31 || !/^[a-zA-Z0-9_-]+$/.test(runId)) {
    throw new Error('Observation eventId or runId is invalid.');
  }
  if (signalCode && !/^[A-Z0-9_-]{2,30}$/.test(signalCode)) {
    throw new Error('Observation signalCode is invalid.');
  }
  if (
    partition === null || partition < 1 || capturedAt === null || capturedAt < 1 ||
    capturedAt > 8_640_000_000_000_000
  ) {
    throw new Error('Observation camera lane or timestamp is invalid.');
  }
  if (
    vehicleCount === null || newVehicleCount === null ||
    helmetlessCount === null || redLightCount === null || overspeedCount === null ||
    accidentCount === null || accidentConfidence === null ||
    ambulanceCount === null || ambulanceConfidence === null
  ) {
    throw new Error('Observation counts or confidence values are invalid.');
  }

  const inputTypes = value.vehicleTypes;
  const vehicleTypes: Record<string, number> = {};
  if (inputTypes !== undefined && inputTypes !== null) {
    if (typeof inputTypes !== 'object' || Array.isArray(inputTypes)) {
      throw new Error('Observation vehicleTypes must be an object.');
    }
    for (const [name, count] of Object.entries(inputTypes as Record<string, unknown>).slice(0, 20)) {
      const cleanName = name.trim().slice(0, 40);
      const cleanCount = boundedInteger(count, 1000);
      if (cleanName && cleanCount !== null) vehicleTypes[cleanName] = cleanCount;
    }
  }

  const inputNewTypes = value.newVehicleTypes;
  const newVehicleTypes: Record<string, number> = {};
  if (inputNewTypes !== undefined && inputNewTypes !== null) {
    if (typeof inputNewTypes !== 'object' || Array.isArray(inputNewTypes)) {
      throw new Error('Observation newVehicleTypes must be an object.');
    }
    for (const [name, count] of Object.entries(inputNewTypes as Record<string, unknown>).slice(0, 20)) {
      const cleanName = name.trim().slice(0, 40);
      const cleanCount = boundedInteger(count, 1000);
      if (cleanName && cleanCount !== null) newVehicleTypes[cleanName] = cleanCount;
    }
  }

  const inputSpeedBuckets = value.speedBuckets;
  const speedBuckets: Record<string, number> = {};
  if (inputSpeedBuckets !== undefined && inputSpeedBuckets !== null) {
    if (typeof inputSpeedBuckets !== 'object' || Array.isArray(inputSpeedBuckets)) {
      throw new Error('Observation speedBuckets must be an object.');
    }
    for (const [bucket, count] of Object.entries(inputSpeedBuckets as Record<string, unknown>).slice(0, 10)) {
      const cleanBucket = bucket.trim();
      const cleanCount = boundedInteger(count, 10000);
      if (VALID_SPEED_BUCKETS.has(cleanBucket) && cleanCount !== null && cleanCount > 0) {
        speedBuckets[cleanBucket] = cleanCount;
      }
    }
  }

  return {
    type: 'surveillance.observation',
    eventId,
    runId,
    partition,
    signalCode,
    capturedAt,
    vehicleCount,
    vehicleTypes,
    newVehicleCount,
    newVehicleTypes,
    helmetlessCount,
    redLightCount,
    overspeedCount,
    speedBuckets,
    avgSpeed,
    accidentCount,
    accidentConfidence,
    ambulanceCount,
    ambulanceConfidence,
  };
}

let surveillanceSchemaEnsured: Promise<void> | null = null;

function severityFromConfidence(confidence: number): 'low' | 'medium' | 'high' {
  if (confidence > 0.8) return 'high';
  if (confidence > 0.5) return 'medium';
  return 'low';
}

function pickPrimaryVehicleType(observation: SurveillanceObservation, fallback: 'Car' | 'Bike'): string {
  for (const source of [observation.newVehicleTypes, observation.vehicleTypes]) {
    for (const [type, count] of Object.entries(source)) {
      if (count > 0 && VALID_RC_VEHICLE_TYPES.has(type)) {
        return type;
      }
    }
  }
  return fallback;
}

async function invalidateRealtimeCaches(hasChallans: boolean): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    const patterns = hasChallans ? ['analytics:*', 'challans:*'] : ['analytics:*'];
    const keysToDelete: string[] = [];
    for (const pattern of patterns) {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length > 0) keysToDelete.push(...keys);
      } while (cursor !== '0');
    }
    if (keysToDelete.length > 0) {
      await redis.del(...Array.from(new Set(keysToDelete)));
    }
  } catch (err) {
    console.warn('⚠️ Failed to invalidate surveillance caches:', (err as Error).message);
  }
}

async function maybeIssueAutomatedChallan(
  client: PoolClient,
  observation: SurveillanceObservation,
  violationType: 'No Helmet' | 'Red Light Violation' | 'Over Speeding',
  vehicleType: string,
  fineAmount: number,
  penaltyPoints: number,
  description: string,
): Promise<boolean> {
  const capturedAt = new Date(observation.capturedAt);
  const location = `${observation.signalCode ? `${observation.signalCode} / ` : ''}Camera ${observation.partition}`;

  // Avoid duplicate challans on consecutive frames for the same camera and violation type.
  const recent = await client.query<{ challan_id: number }>(
    `SELECT challan_id
     FROM vehicle_challan_details
     WHERE officer_name = 'Automated Surveillance'
       AND location = $1
       AND violation_type = $2
       AND COALESCE(signal_code, '') = COALESCE($3, '')
       AND created_at >= $4::timestamp - INTERVAL '10 seconds'
     LIMIT 1`,
    [location, violationType, observation.signalCode, capturedAt]
  );
  if (recent.rows[0]) return false;

  const cleanSignal = (observation.signalCode || 'SIM').replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'SIM';
  const suffix = String(Math.floor(observation.capturedAt / 1000) % 1000).padStart(3, '0');
  const registrationNumber = `SURV-${cleanSignal}-L${observation.partition}-${suffix}`.slice(0, 20);

  await client.query(
    `INSERT INTO vehicle_rc_details (registration_number, owner_name, vehicle_type)
     VALUES ($1, 'Unidentified (Surveillance)', $2)
     ON CONFLICT (registration_number) DO NOTHING`,
    [registrationNumber, VALID_RC_VEHICLE_TYPES.has(vehicleType) ? vehicleType : 'Car']
  );

  const year2 = String(capturedAt.getUTCFullYear()).slice(-2);
  const challanNumber = `CH${year2}${randomBytes(3).toString('hex').toUpperCase()}`;

  await client.query(
    `INSERT INTO vehicle_challan_details (
       registration_number, challan_number, violation_type, violation_description,
       fine_amount, penalty_amount, penalty_points, challan_status,
       location, signal_code, officer_name, captured_speed,
       issue_date, due_date, created_at
     ) VALUES (
       $1, $2, $3, $4,
       $5, 0, $6, 'pending',
       $7, $8, 'Automated Surveillance', $9,
       $10::date, ($10::date + 15), $10::timestamp
     )`,
    [
      registrationNumber,
      challanNumber,
      violationType,
      description,
      fineAmount,
      penaltyPoints,
      location,
      observation.signalCode,
      observation.avgSpeed,
      capturedAt,
    ]
  );
  return true;
}

export class SurveillanceModel {
  static async ensureSchema(): Promise<void> {
    if (!surveillanceSchemaEnsured) {
      surveillanceSchemaEnsured = (async () => {
        try {
          await pool.query(`
            ALTER TABLE surveillance_observations
              ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30),
              ADD COLUMN IF NOT EXISTS new_vehicle_count INTEGER NOT NULL DEFAULT 0,
              ADD COLUMN IF NOT EXISTS new_vehicle_types JSONB NOT NULL DEFAULT '{}'::jsonb,
              ADD COLUMN IF NOT EXISTS helmetless_count INTEGER NOT NULL DEFAULT 0,
              ADD COLUMN IF NOT EXISTS red_light_count INTEGER NOT NULL DEFAULT 0,
              ADD COLUMN IF NOT EXISTS overspeed_count INTEGER NOT NULL DEFAULT 0,
              ADD COLUMN IF NOT EXISTS speed_buckets JSONB NOT NULL DEFAULT '{}'::jsonb,
              ADD COLUMN IF NOT EXISTS avg_speed NUMERIC(6,2);

            ALTER TABLE accidents
              ADD COLUMN IF NOT EXISTS source_run_id VARCHAR(80),
              ADD COLUMN IF NOT EXISTS camera_lane SMALLINT,
              ADD COLUMN IF NOT EXISTS last_detected_at TIMESTAMPTZ,
              ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30);

            ALTER TABLE vehicle_logs
              ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30);

            ALTER TABLE vehicle_challan_details
              ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30),
              ADD COLUMN IF NOT EXISTS log_id INT REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
              ADD COLUMN IF NOT EXISTS captured_speed NUMERIC(6,2);
          `);
        } catch (err) {
          surveillanceSchemaEnsured = null;
          throw err;
        }
      })();
    }
    await surveillanceSchemaEnsured;
  }

  static async ingest(input: unknown): Promise<SurveillanceObservation> {
    await this.ensureSchema();
    const observation = parseObservation(input);
    const client = await pool.connect();
    let createdChallan = false;
    let shouldInvalidate = false;
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO surveillance_observations (
           event_id, run_id, lane, captured_at, vehicle_count, vehicle_types,
           signal_code, new_vehicle_count, new_vehicle_types,
           helmetless_count, red_light_count, overspeed_count, speed_buckets, avg_speed,
           accident_count, accident_confidence, ambulance_count, ambulance_confidence
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10, $11, $12, $13::jsonb, $14, $15, $16, $17, $18)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING observation_id`,
        [
          observation.eventId,
          observation.runId,
          observation.partition,
          new Date(observation.capturedAt),
          observation.vehicleCount,
          JSON.stringify(observation.vehicleTypes),
          observation.signalCode,
          observation.newVehicleCount,
          JSON.stringify(observation.newVehicleTypes),
          observation.helmetlessCount,
          observation.redLightCount,
          observation.overspeedCount,
          JSON.stringify(observation.speedBuckets),
          observation.avgSpeed,
          observation.accidentCount,
          observation.accidentConfidence,
          observation.ambulanceCount,
          observation.ambulanceConfidence,
        ]
      );

      if (inserted.rowCount) {
        shouldInvalidate = true;
        // Serialize incident lifecycle writes per run and camera when workers scale out.
        await client.query(
          'SELECT pg_advisory_xact_lock(hashtext($1), $2::integer)',
          [observation.runId, observation.partition]
        );
        const capturedAt = new Date(observation.capturedAt);
        await client.query(
          `UPDATE accidents
           SET status = 'cleared', completed_at = last_detected_at + INTERVAL '5 seconds'
           WHERE source_run_id = $1 AND camera_lane = $2
             AND completed_at IS NULL
             AND last_detected_at < $3 - INTERVAL '5 seconds'`,
          [observation.runId, observation.partition, capturedAt]
        );

        if (observation.accidentCount > 0) {
          const severity = severityFromConfidence(observation.accidentConfidence);
          const description = `Surveillance detected a possible accident on camera ${observation.partition} (confidence ${observation.accidentConfidence.toFixed(2)}). Review this detection before taking action.`;
          const incidentLocation = `${observation.signalCode ? `${observation.signalCode} / ` : ''}Camera ${observation.partition}`;
          const activeIncident = await client.query<{ accident_id: string }>(
            `SELECT accident_id
             FROM accidents
             WHERE source_run_id = $1 AND camera_lane = $2
               AND completed_at IS NULL
               AND last_detected_at >= $3 - INTERVAL '5 seconds'
             ORDER BY last_detected_at DESC
             LIMIT 1
             FOR UPDATE`,
            [observation.runId, observation.partition, capturedAt]
          );
          if (activeIncident.rows[0]) {
            await client.query(
              `UPDATE accidents
               SET confidence = GREATEST(confidence, $2),
                   total_vehicles = GREATEST(COALESCE(total_vehicles, 0), $3),
                   total_frames = COALESCE(total_frames, 0) + 1,
                   severity = CASE
                     WHEN GREATEST(confidence, $2) > 0.8 THEN 'high'
                     WHEN GREATEST(confidence, $2) > 0.5 THEN 'medium'
                     ELSE severity
                   END,
                   description = $4, signal_code = $5, status = 'detected', last_detected_at = $6,
                   location = $7
               WHERE accident_id = $1`,
              [activeIncident.rows[0].accident_id, observation.accidentConfidence, observation.vehicleCount, description, observation.signalCode, capturedAt, incidentLocation]
            );
          } else {
            const incidentId = `SURV-${observation.runId}-L${observation.partition}-${Math.floor(observation.capturedAt / 1000)}`;
            await client.query(
              `INSERT INTO accidents (
                 accident_id, first_detected_frame, total_frames, confidence, status,
                 total_vehicles, location, signal_code, description, severity, has_recording,
                 occurred_at, completed_at, source_run_id, camera_lane, last_detected_at
               ) VALUES ($1, 1, 1, $2, 'detected', $3, $4, $5, $6, $7, FALSE, $8, NULL, $9, $10, $8)
               ON CONFLICT (accident_id) DO UPDATE SET
                 confidence = GREATEST(accidents.confidence, EXCLUDED.confidence),
                 total_vehicles = GREATEST(COALESCE(accidents.total_vehicles, 0), EXCLUDED.total_vehicles),
                 total_frames = COALESCE(accidents.total_frames, 0) + 1,
                 last_detected_at = EXCLUDED.last_detected_at`,
              [incidentId, observation.accidentConfidence, observation.vehicleCount, incidentLocation, observation.signalCode, description, severity, capturedAt, observation.runId, observation.partition]
            );
          }
        }

        if (observation.helmetlessCount > 0) {
          const issued = await maybeIssueAutomatedChallan(
            client,
            observation,
            'No Helmet',
            'Bike',
            500,
            1,
            `Automated surveillance detected ${observation.helmetlessCount} two-wheeler rider(s) without a helmet on Camera ${observation.partition}.`
          );
          if (issued) createdChallan = true;
        }
        if (observation.redLightCount > 0) {
          const issued = await maybeIssueAutomatedChallan(
            client,
            observation,
            'Red Light Violation',
            pickPrimaryVehicleType(observation, 'Car'),
            1000,
            2,
            `Automated surveillance detected ${observation.redLightCount} red-light crossing(s) on Camera ${observation.partition}.`
          );
          if (issued) createdChallan = true;
        }
        if (observation.overspeedCount > 0) {
          const speedNote = observation.avgSpeed != null ? ` (estimated ${observation.avgSpeed} km/h)` : '';
          const issued = await maybeIssueAutomatedChallan(
            client,
            observation,
            'Over Speeding',
            pickPrimaryVehicleType(observation, 'Car'),
            2000,
            3,
            `Automated surveillance detected ${observation.overspeedCount} overspeeding vehicle(s)${speedNote} on Camera ${observation.partition}.`
          );
          if (issued) createdChallan = true;
        }
      }
      await client.query('COMMIT');
      if (shouldInvalidate) {
        void invalidateRealtimeCaches(createdChallan);
      }
      return observation;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  static async getRecent(limit = 50, signalCode?: string) {
    await this.ensureSchema();
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 50, 100));
    const { rows } = await pool.query(
      `SELECT event_id, run_id, lane, signal_code, captured_at, vehicle_count, vehicle_types,
              new_vehicle_count, new_vehicle_types,
              helmetless_count, red_light_count, overspeed_count, speed_buckets, avg_speed,
              accident_count, accident_confidence, ambulance_count, ambulance_confidence
       FROM surveillance_observations
       WHERE ($2::text IS NULL OR UPPER(COALESCE(signal_code, '')) = UPPER($2))
       ORDER BY captured_at DESC, observation_id DESC
       LIMIT $1`,
      [safeLimit, signalCode?.trim() || null]
    );
    return rows.map((row) => ({
      eventId: row.event_id,
      runId: row.run_id,
      partition: Number(row.lane),
      signalCode: row.signal_code ?? null,
      capturedAt: row.captured_at instanceof Date ? row.captured_at.getTime() : new Date(row.captured_at).getTime(),
      vehicleCount: Number(row.vehicle_count),
      vehicleTypes: row.vehicle_types ?? {},
      newVehicleCount: Number(row.new_vehicle_count ?? 0),
      newVehicleTypes: row.new_vehicle_types ?? {},
      helmetlessCount: Number(row.helmetless_count ?? 0),
      redLightCount: Number(row.red_light_count ?? 0),
      overspeedCount: Number(row.overspeed_count ?? 0),
      speedBuckets: row.speed_buckets ?? {},
      avgSpeed: row.avg_speed != null ? Number(row.avg_speed) : null,
      accidentCount: Number(row.accident_count),
      accidentConfidence: Number(row.accident_confidence),
      ambulanceCount: Number(row.ambulance_count),
      ambulanceConfidence: Number(row.ambulance_confidence),
    }));
  }

}
