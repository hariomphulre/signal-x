import pool from '../config/db';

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
  accidentCount: number;
  accidentConfidence: number;
  ambulanceCount: number;
  ambulanceConfidence: number;
};

const boundedInteger = (value: unknown, max: number): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : null;

const boundedConfidence = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;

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
    vehicleCount === null || newVehicleCount === null || accidentCount === null || accidentConfidence === null ||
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
    accidentCount,
    accidentConfidence,
    ambulanceCount,
    ambulanceConfidence,
  };
}

export class SurveillanceModel {
  static async ingest(input: unknown): Promise<SurveillanceObservation> {
    const observation = parseObservation(input);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO surveillance_observations (
           event_id, run_id, lane, captured_at, vehicle_count, vehicle_types,
           signal_code, new_vehicle_count, new_vehicle_types,
           accident_count, accident_confidence, ambulance_count, ambulance_confidence
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10, $11, $12, $13)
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
          observation.accidentCount,
          observation.accidentConfidence,
          observation.ambulanceCount,
          observation.ambulanceConfidence,
        ]
      );

      if (inserted.rowCount) {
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
          const description = `ONNX surveillance detected a possible accident on camera ${observation.partition} (confidence ${observation.accidentConfidence.toFixed(2)}). Review this detection before taking action.`;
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
               SET confidence = GREATEST(confidence, $2), total_vehicles = $3,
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
               ) VALUES ($1, NULL, 0, $2, 'detected', $3, $4, $5, $6, 'low', FALSE, $7, NULL, $8, $9, $7)`,
              [incidentId, observation.accidentConfidence, observation.vehicleCount, incidentLocation, observation.signalCode, description, capturedAt, observation.runId, observation.partition]
            );
          }
        }
      }
      await client.query('COMMIT');
      return observation;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  static async getRecent(limit = 50, signalCode?: string) {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 50, 100));
    const { rows } = await pool.query(
      `SELECT event_id, run_id, lane, signal_code, captured_at, vehicle_count, vehicle_types,
              new_vehicle_count, new_vehicle_types,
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
      accidentCount: Number(row.accident_count),
      accidentConfidence: Number(row.accident_confidence),
      ambulanceCount: Number(row.ambulance_count),
      ambulanceConfidence: Number(row.ambulance_confidence),
    }));
  }

}
