import pool from '../config/db';
import {
  VehicleLogResponse,
  PaginatedResponse,
  PaginationQuery,
} from '../types';

interface LogQuery extends PaginationQuery {
  search?:       string;
  speeding?:     string;
  helmetless?:   string;
  redLight?:     string;
  tripling?:     string;
  from?:         string;
  to?:           string;
  vehicleType?:  string;
  signalCode?:   string;
}

interface LogResultRow {
  record_id: string;
  source: 'vehicle' | 'surveillance';
  detected_at: Date | string;
  location: string;
  license_no: string | null;
  vehicle_type: string;
  speed: number | string | null;
  helmet_status: boolean | null;
  red_light_cross: boolean | null;
  tripling: boolean | null;
  vehicle_types: Record<string, number>;
  signal_code: string | null;
  vehicle_count: number;
  accident_count: number;
  ambulance_count: number;
  display_vehicle_type: string;
}

const parseVehicleTypes = (value?: string): string[] =>
  value
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

export class LogModel {
  static async getAll(query: LogQuery): Promise<PaginatedResponse<VehicleLogResponse>> {
    const requestedLimit = Number.parseInt(String(query.limit ?? 20), 10);
    const requestedPage = Number.parseInt(String(query.page ?? 1), 10);
    const limit = Number.isFinite(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 100) : 20;
    const page = Number.isFinite(requestedPage) ? Math.max(requestedPage, 1) : 1;
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const values: unknown[]    = [];
    let idx = 1;

    if (query.search) {
      conditions.push(`(
        record_id ILIKE $${idx}
        OR COALESCE(license_no, '') ILIKE $${idx}
        OR location     ILIKE $${idx}
        OR vehicle_type ILIKE $${idx}
        OR vehicle_types::text ILIKE $${idx}
      )`);
      values.push(`%${query.search}%`);
      idx++;
    }
    if (query.speeding === 'true')   conditions.push(`speed > 60`);
    if (query.helmetless === 'true') conditions.push(`(helmet_status = FALSE)`);
    if (query.redLight === 'true')   conditions.push(`red_light_cross = TRUE`);
    if (query.tripling === 'true')   conditions.push(`vehicle_type = 'Bike' AND tripling = TRUE`);
    if (query.from) {
      conditions.push(`detected_at >= $${idx++}`);
      values.push(query.from);
    }
    if (query.to) {
      conditions.push(`detected_at <= $${idx++}`);
      values.push(query.to);
    }
    if (query.signalCode) {
      conditions.push(`UPPER(COALESCE(signal_code, '')) = UPPER($${idx++})`);
      values.push(query.signalCode.trim());
    }
    const vehicleTypes = parseVehicleTypes(query.vehicleType);
    if (vehicleTypes.length > 0) {
      conditions.push(`(vehicle_type = ANY($${idx}::text[]) OR vehicle_types ?| $${idx}::text[])`);
      values.push(vehicleTypes);
      idx++;
    }

    const surveillanceOnly = `
      source = 'vehicle'
      OR vehicle_count > 0 OR vehicle_types <> '{}'::jsonb
      OR helmetless_count > 0 OR red_light_count > 0 OR overspeed_count > 0
      OR accident_count > 0 OR ambulance_count > 0
    `;
    const allConditions = [`(${surveillanceOnly})`, ...conditions];
    const where = `WHERE ${allConditions.join(' AND ')}`;
    const unifiedLogs = `
      WITH surveillance_activity AS (
        SELECT observation.*,
          LAG(accident_count) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_accident_count,
          LAG(ambulance_count) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_ambulance_count,
          LAG(captured_at) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_captured_at
        FROM surveillance_observations observation
      ),
      unified_logs AS (
        SELECT
          'VEH-' || LPAD(log_id::text, 6, '0') AS record_id,
          'vehicle'::text AS source,
          detected_at,
          location,
          license_no::text AS license_no,
          vehicle_type::text AS vehicle_type,
          signal_code,
          speed::numeric AS speed,
          helmet_status,
          red_light_cross,
          tripling,
          '{}'::jsonb AS vehicle_types,
          0::integer AS vehicle_count,
          0::integer AS helmetless_count,
          0::integer AS red_light_count,
          0::integer AS overspeed_count,
          0::integer AS accident_count,
          0::integer AS ambulance_count
        FROM vehicle_logs
        UNION ALL
        SELECT
          'SURV-' || observation_id::text AS record_id,
          'surveillance'::text AS source,
          captured_at AS detected_at,
          COALESCE(signal_code || ' / ', '') || 'Camera ' || lane::text AS location,
          NULL::text AS license_no,
          'Surveillance observation'::text AS vehicle_type,
          signal_code,
          avg_speed AS speed,
          CASE
            WHEN helmetless_count > 0 THEN FALSE
            WHEN COALESCE((new_vehicle_types->>'Bike')::int, 0) > 0 THEN TRUE
            ELSE NULL::boolean
          END AS helmet_status,
          CASE
            WHEN red_light_count > 0 THEN TRUE
            ELSE NULL::boolean
          END AS red_light_cross,
          NULL::boolean AS tripling,
          new_vehicle_types AS vehicle_types,
          new_vehicle_count AS vehicle_count,
          helmetless_count,
          red_light_count,
          overspeed_count,
          accident_count,
          ambulance_count
        FROM surveillance_activity
        WHERE new_vehicle_count > 0
          OR helmetless_count > 0
          OR red_light_count > 0
          OR overspeed_count > 0
          OR (
            accident_count > 0 AND (
              COALESCE(previous_accident_count, 0) = 0
              OR captured_at - previous_captured_at > INTERVAL '5 seconds'
            )
          )
          OR (
            ambulance_count > 0 AND (
              COALESCE(previous_ambulance_count, 0) = 0
              OR captured_at - previous_captured_at > INTERVAL '5 seconds'
            )
          )
      )
    `;

    const [dataResult, countResult] = await Promise.all([
      pool.query<LogResultRow>(
        `${unifiedLogs}
         SELECT *,
           CASE WHEN source = 'surveillance' THEN concat_ws(' · ',
             CASE WHEN vehicle_count > 0 THEN vehicle_count::text ||
               CASE WHEN vehicle_count = 1 THEN ' newly detected vehicle' ELSE ' newly detected vehicles' END ||
               CASE WHEN vehicle_types = '{}'::jsonb THEN '' ELSE ' (' || (
                 SELECT string_agg(type_entry.key || ' ' || type_entry.value, ', ' ORDER BY type_entry.key)
                 FROM jsonb_each_text(vehicle_types) AS type_entry(key, value)
               ) || ')' END
             END,
             CASE WHEN helmetless_count > 0 THEN helmetless_count::text || ' helmet-less' END,
             CASE WHEN red_light_count > 0 THEN red_light_count::text || ' red-light violation(s)' END,
             CASE WHEN overspeed_count > 0 THEN overspeed_count::text || ' overspeeding' END,
             CASE WHEN accident_count > 0 THEN accident_count::text || ' accident detection(s)' END,
             CASE WHEN ambulance_count > 0 THEN ambulance_count::text || ' ambulance detection(s)' END
           ) ELSE vehicle_type END AS display_vehicle_type
         FROM unified_logs ${where}
         ORDER BY detected_at DESC, record_id DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...values, limit, offset]
      ),
      pool.query<{ count: string }>(
        `${unifiedLogs} SELECT COUNT(*) FROM unified_logs ${where}`,
        values
      ),
    ]);

    return {
      data: dataResult.rows.map((r) => ({
        id:            r.record_id,
        dateTime:      r.detected_at instanceof Date ? r.detected_at.toISOString() : r.detected_at,
        location:      r.location,
        signalCode:    r.signal_code,
        licenseNo:     r.license_no ?? 'Not identified',
        vehicleType:   r.display_vehicle_type,
        speed:         r.speed === null ? null : Number(r.speed),
        helmetStatus:  r.helmet_status === null ? 'N/A' : Boolean(r.helmet_status),
        redLightCross: r.red_light_cross,
        tripling:      r.tripling,
      })),
      total: parseInt(countResult.rows[0].count),
      page,
      limit,
    };
  }
}
