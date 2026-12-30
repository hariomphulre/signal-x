import pool from '../config/db';
import {
  NameCount,
  HourlyTraffic,
  SpeedRange,
  AnalyticsStats,
  Hotspot,
  Severity,
} from '../types';

interface DateRangeQuery {
  from?: string;
  to?:   string;
  signalCode?: string;
}

// Build a WHERE clause from optional date range
function buildDateFilter(
  from: string | undefined,
  to:   string | undefined,
  col:  string,
  startIdx: number,
  signalCode?: string
): { clause: string; values: string[]; nextIdx: number } {
  const conditions: string[] = [];
  const values: string[]     = [];
  let idx = startIdx;

  if (from) { conditions.push(`${col} >= $${idx++}`); values.push(from); }
  if (to)   { conditions.push(`${col} <= $${idx++}`); values.push(to); }
  if (signalCode) {
    conditions.push(`UPPER(COALESCE(signal_code, '')) = UPPER($${idx++})`);
    values.push(signalCode.trim());
  }

  return {
    clause:  conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
    nextIdx: idx,
  };
}

// Static GPS coordinates for known locations
const LOCATION_COORDS: Record<string, { lat: number; lng: number }> = {
  'MG Road Junction':       { lat: 28.6139, lng: 77.2090 },
  'Connaught Place':        { lat: 28.6315, lng: 77.2167 },
  'NH-8 Toll Plaza':        { lat: 28.5033, lng: 77.0886 },
  'Airport Road':           { lat: 28.5562, lng: 77.0999 },
  'Railway Station Chowk':  { lat: 28.6432, lng: 77.2201 },
  'Civil Lines':            { lat: 28.6795, lng: 77.2290 },
  'Sadar Bazaar':           { lat: 28.6577, lng: 77.1964 },
  'Bus Stand':              { lat: 28.6272, lng: 77.2190 },
  'Industrial Area Gate 4': { lat: 28.5832, lng: 77.3210 },
  'Gurgaon Toll':           { lat: 28.4744, lng: 77.0266 },
  'Lajpat Nagar':           { lat: 28.5647, lng: 77.2430 },
  'Karol Bagh':             { lat: 28.6514, lng: 77.1907 },
  'Nehru Place':            { lat: 28.5477, lng: 77.2519 },
  'Rajpath':                { lat: 28.6129, lng: 77.2295 },
};

export class AnalyticsModel {
  // GET /analytics/violations
  static async getViolations(query: DateRangeQuery): Promise<{ data: NameCount[] }> {
    const { clause, values } = buildDateFilter(query.from, query.to, 'detected_at', 1, query.signalCode);

    interface Row {
      'Helmet-less': string;
      'Tripling':    string;
      'Red Light':   string;
      'Over Speed':  string;
    }

    const { rows } = await pool.query<Row>(`
      SELECT
        SUM(CASE WHEN vehicle_type = 'Bike' AND helmet_status = FALSE THEN 1 ELSE 0 END) AS "Helmet-less",
        SUM(CASE WHEN vehicle_type = 'Bike' AND tripling = TRUE        THEN 1 ELSE 0 END) AS "Tripling",
        SUM(CASE WHEN red_light_cross = TRUE                            THEN 1 ELSE 0 END) AS "Red Light",
        SUM(CASE WHEN speed > 60                                        THEN 1 ELSE 0 END) AS "Over Speed"
      FROM vehicle_logs ${clause}
    `, values);

    const r = rows[0];
    return {
      data: [
        { name: 'Helmet-less', count: parseInt(r['Helmet-less'] ?? '0') },
        { name: 'Tripling',    count: parseInt(r['Tripling']    ?? '0') },
        { name: 'Red Light',   count: parseInt(r['Red Light']   ?? '0') },
        { name: 'Over Speed',  count: parseInt(r['Over Speed']  ?? '0') },
      ],
    };
  }

  // GET /analytics/vehicle-types
  static async getVehicleTypes(query: DateRangeQuery): Promise<{ data: NameCount[] }> {
    const { clause, values } = buildDateFilter(query.from, query.to, 'detected_at', 1, query.signalCode);

    const { rows } = await pool.query<{ name: string; count: string }>(
      `WITH detected_types AS (
         SELECT vehicle_type AS name, 1::bigint AS count, detected_at, signal_code
         FROM vehicle_logs
         UNION ALL
         SELECT type_entry.key AS name, type_entry.value::bigint AS count, observation.captured_at AS detected_at,
                observation.signal_code
         FROM surveillance_observations observation
         CROSS JOIN LATERAL jsonb_each_text(observation.new_vehicle_types) AS type_entry(key, value)
       )
       SELECT name, SUM(count) AS count
       FROM detected_types ${clause}
       GROUP BY name
       ORDER BY count DESC`,
      values
    );

    return { data: rows.map((r) => ({ name: r.name, count: parseInt(r.count) })) };
  }

  // GET /analytics/hourly-traffic
  static async getHourlyTraffic(query: DateRangeQuery): Promise<{ data: HourlyTraffic[] }> {
    const { clause, values } = buildDateFilter(query.from, query.to, 'detected_at', 1, query.signalCode);

    const { rows } = await pool.query<{
      hour: string;
      bucket_start: Date | string;
      vehicles: string;
      violations: string;
      lane1: string;
      lane2: string;
      lane3: string;
      lane4: string;
      speed: string;
      helmet: string;
      tripling: string;
      red_light: string;
      accident_events: string;
      ambulance_events: string;
    }>(
      `WITH surveillance_activity AS (
         SELECT observation.*,
           LAG(accident_count) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_accident_count,
           LAG(ambulance_count) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_ambulance_count,
           LAG(captured_at) OVER (PARTITION BY run_id, lane ORDER BY captured_at, observation_id) AS previous_captured_at
         FROM surveillance_observations observation
       ),
       hourly_detections AS (
         SELECT detected_at, 1::bigint AS vehicles,
           CASE WHEN speed > 60 OR (vehicle_type = 'Bike' AND helmet_status = FALSE)
             OR red_light_cross = TRUE OR (vehicle_type = 'Bike' AND tripling = TRUE)
             THEN 1::bigint ELSE 0::bigint END AS violations,
           NULL::smallint AS lane,
           CASE WHEN speed > 60 THEN 1::bigint ELSE 0::bigint END AS speed_violations,
           CASE WHEN vehicle_type = 'Bike' AND helmet_status = FALSE THEN 1::bigint ELSE 0::bigint END AS helmet_violations,
           CASE WHEN vehicle_type = 'Bike' AND tripling = TRUE THEN 1::bigint ELSE 0::bigint END AS tripling_violations,
           CASE WHEN red_light_cross = TRUE THEN 1::bigint ELSE 0::bigint END AS red_light_violations,
           0::bigint AS accident_events,
           0::bigint AS ambulance_events,
           signal_code
         FROM vehicle_logs
         UNION ALL
         SELECT captured_at AS detected_at, new_vehicle_count::bigint AS vehicles,
           0::bigint AS violations, lane,
           0::bigint AS speed_violations, 0::bigint AS helmet_violations,
           0::bigint AS tripling_violations, 0::bigint AS red_light_violations,
           CASE WHEN accident_count > 0 AND (
             COALESCE(previous_accident_count, 0) = 0
             OR captured_at - previous_captured_at > INTERVAL '5 seconds'
           ) THEN 1::bigint ELSE 0::bigint END AS accident_events,
           CASE WHEN ambulance_count > 0 AND (
             COALESCE(previous_ambulance_count, 0) = 0
             OR captured_at - previous_captured_at > INTERVAL '5 seconds'
           ) THEN 1::bigint ELSE 0::bigint END AS ambulance_events,
           signal_code
         FROM surveillance_activity
       )
       SELECT
         TO_CHAR(DATE_TRUNC('hour', detected_at), 'MM-DD HH24:MI') AS hour,
         DATE_TRUNC('hour', detected_at) AS bucket_start,
         SUM(vehicles) AS vehicles,
         SUM(violations) AS violations,
         COALESCE(SUM(vehicles) FILTER (WHERE lane = 1), 0) AS lane1,
         COALESCE(SUM(vehicles) FILTER (WHERE lane = 2), 0) AS lane2,
         COALESCE(SUM(vehicles) FILTER (WHERE lane = 3), 0) AS lane3,
         COALESCE(SUM(vehicles) FILTER (WHERE lane = 4), 0) AS lane4,
         SUM(speed_violations) AS speed,
         SUM(helmet_violations) AS helmet,
         SUM(tripling_violations) AS tripling,
         SUM(red_light_violations) AS red_light,
         SUM(accident_events) AS accident_events,
         SUM(ambulance_events) AS ambulance_events
       FROM hourly_detections ${clause}
       GROUP BY DATE_TRUNC('hour', detected_at)
       ORDER BY DATE_TRUNC('hour', detected_at)`,
      values
    );

    return {
      data: rows.map((r) => ({
        hour:       r.hour,
        bucketStart: r.bucket_start instanceof Date ? r.bucket_start.toISOString() : new Date(r.bucket_start).toISOString(),
        vehicles:   parseInt(r.vehicles),
        violations: parseInt(r.violations),
        laneCounts: {
          1: parseInt(r.lane1 ?? '0'),
          2: parseInt(r.lane2 ?? '0'),
          3: parseInt(r.lane3 ?? '0'),
          4: parseInt(r.lane4 ?? '0'),
        },
        violationCounts: {
          speed: parseInt(r.speed ?? '0'),
          helmet: parseInt(r.helmet ?? '0'),
          tripling: parseInt(r.tripling ?? '0'),
          redLight: parseInt(r.red_light ?? '0'),
        },
        accidentEvents: parseInt(r.accident_events ?? '0'),
        ambulanceEvents: parseInt(r.ambulance_events ?? '0'),
      })),
    };
  }

  // GET /analytics/speed-distribution
  static async getSpeedDistribution(query: DateRangeQuery): Promise<{ data: SpeedRange[] }> {
    const { clause, values } = buildDateFilter(query.from, query.to, 'detected_at', 1, query.signalCode);

    interface SpeedRow {
      '0-20':   string;
      '21-40':  string;
      '41-60':  string;
      '61-80':  string;
      '81-100': string;
      '100+':   string;
    }

    const { rows } = await pool.query<SpeedRow>(
      `SELECT
         SUM(CASE WHEN speed BETWEEN 0  AND 20  THEN 1 ELSE 0 END) AS "0-20",
         SUM(CASE WHEN speed BETWEEN 21 AND 40  THEN 1 ELSE 0 END) AS "21-40",
         SUM(CASE WHEN speed BETWEEN 41 AND 60  THEN 1 ELSE 0 END) AS "41-60",
         SUM(CASE WHEN speed BETWEEN 61 AND 80  THEN 1 ELSE 0 END) AS "61-80",
         SUM(CASE WHEN speed BETWEEN 81 AND 100 THEN 1 ELSE 0 END) AS "81-100",
         SUM(CASE WHEN speed > 100              THEN 1 ELSE 0 END) AS "100+"
       FROM vehicle_logs ${clause}`,
      values
    );

    const r = rows[0];
    return {
      data: [
        { range: '0-20',   count: parseInt(r['0-20']   ?? '0') },
        { range: '21-40',  count: parseInt(r['21-40']  ?? '0') },
        { range: '41-60',  count: parseInt(r['41-60']  ?? '0') },
        { range: '61-80',  count: parseInt(r['61-80']  ?? '0') },
        { range: '81-100', count: parseInt(r['81-100'] ?? '0') },
        { range: '100+',   count: parseInt(r['100+']   ?? '0') },
      ],
    };
  }

  // GET /analytics/stats - Optimized to use single query
  static async getStats(query: DateRangeQuery = {}): Promise<AnalyticsStats> {
    const { rows } = await pool.query<{
      total: string;
      violations: string;
      helmetless: string;
      tripling: string;
      redLightCross: string;
      accidents: string;
      activeAmbulances: string;
    }>(`
      WITH all_traffic AS (
        SELECT 1::bigint AS vehicles, speed, vehicle_type, helmet_status, red_light_cross, tripling,
               signal_code
        FROM vehicle_logs
        UNION ALL
        SELECT new_vehicle_count::bigint AS vehicles, NULL::numeric AS speed, NULL::text AS vehicle_type,
          NULL::boolean AS helmet_status, FALSE AS red_light_cross, FALSE AS tripling, signal_code
        FROM surveillance_observations
      )
      SELECT
        COALESCE(SUM(vehicles), 0) AS total,
        COALESCE(SUM(CASE
          WHEN speed > 60
            OR (vehicle_type = 'Bike' AND helmet_status = FALSE)
            OR red_light_cross = TRUE
            OR (vehicle_type = 'Bike' AND tripling = TRUE)
          THEN 1 ELSE 0
        END), 0) AS violations,
        COALESCE(SUM(CASE WHEN vehicle_type = 'Bike' AND helmet_status = FALSE THEN 1 ELSE 0 END), 0) AS helmetless,
        COALESCE(SUM(CASE WHEN vehicle_type = 'Bike' AND tripling = TRUE THEN 1 ELSE 0 END), 0) AS tripling,
        COALESCE(SUM(CASE WHEN red_light_cross = TRUE THEN 1 ELSE 0 END), 0) AS redLightCross,
        (SELECT COUNT(*) FROM accidents
         WHERE $1::text IS NULL OR UPPER(COALESCE(signal_code, '')) = UPPER($1)) AS accidents,
        (SELECT COALESCE(SUM(ambulance_count), 0)
         FROM (
           SELECT DISTINCT ON (lane) ambulance_count
           FROM surveillance_observations
           WHERE captured_at >= NOW() - INTERVAL '10 seconds'
             AND ($1::text IS NULL OR UPPER(COALESCE(signal_code, '')) = UPPER($1))
           ORDER BY lane, captured_at DESC, observation_id DESC
         ) AS latest_lane_observations) AS "activeAmbulances"
      FROM all_traffic
      WHERE $1::text IS NULL OR UPPER(COALESCE(signal_code, '')) = UPPER($1)
    `, [query.signalCode?.trim() || null]);

    const row = rows[0];
    return {
      totalVehicles:   parseInt(row.total),
      totalViolations: parseInt(row.violations),
      helmetless:      parseInt(row.helmetless ?? '0'),
      tripling:        parseInt(row.tripling ?? '0'),
      redLightCross:   parseInt(row.redLightCross ?? '0'),
      totalAccidents:  parseInt(row.accidents ?? '0'),
      activeAmbulances: parseInt(row.activeAmbulances ?? '0'),
    };
  }

  // GET /analytics/hotspots
  static async getHotspots(query: DateRangeQuery): Promise<{ data: Hotspot[] }> {
    const { clause, values } = buildDateFilter(query.from, query.to, 'detected_at', 1, query.signalCode);

    const violationFilter = `speed > 60
        OR (vehicle_type = 'Bike' AND helmet_status = FALSE)
        OR red_light_cross = TRUE
        OR (vehicle_type = 'Bike' AND tripling = TRUE)`;

    const whereClause = clause
      ? `${clause} AND (${violationFilter})`
      : `WHERE (${violationFilter})`;

    const { rows } = await pool.query<{ location: string; violations: string; severity: Severity }>(
      `SELECT
         location,
         COUNT(*) AS violations,
         CASE
           WHEN COUNT(*) > 10 THEN 'high'
           WHEN COUNT(*) > 4  THEN 'medium'
           ELSE 'low'
         END AS severity
       FROM vehicle_logs
       ${whereClause}
       GROUP BY location
       ORDER BY violations DESC`,
      values
    );

    return {
      data: rows.map((r) => ({
        name:       r.location,
        violations: parseInt(r.violations),
        lat:        LOCATION_COORDS[r.location]?.lat ?? 28.6139,
        lng:        LOCATION_COORDS[r.location]?.lng ?? 77.2090,
        severity:   r.severity,
      })),
    };
  }
}
