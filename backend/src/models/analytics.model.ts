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
      WITH all_violations AS (
        SELECT
          CASE WHEN vehicle_type = 'Bike' AND helmet_status = FALSE THEN 1::bigint ELSE 0::bigint END AS helmetless,
          CASE WHEN vehicle_type = 'Bike' AND tripling = TRUE        THEN 1::bigint ELSE 0::bigint END AS tripling,
          CASE WHEN red_light_cross = TRUE                            THEN 1::bigint ELSE 0::bigint END AS red_light,
          CASE WHEN speed > 60                                        THEN 1::bigint ELSE 0::bigint END AS overspeed,
          detected_at,
          signal_code
        FROM vehicle_logs
        UNION ALL
        SELECT
          helmetless_count::bigint AS helmetless,
          0::bigint                AS tripling,
          red_light_count::bigint  AS red_light,
          overspeed_count::bigint  AS overspeed,
          captured_at              AS detected_at,
          signal_code
        FROM surveillance_observations
        WHERE helmetless_count > 0 OR red_light_count > 0 OR overspeed_count > 0
      )
      SELECT
        COALESCE(SUM(helmetless), 0) AS "Helmet-less",
        COALESCE(SUM(tripling),   0) AS "Tripling",
        COALESCE(SUM(red_light),  0) AS "Red Light",
        COALESCE(SUM(overspeed),  0) AS "Over Speed"
      FROM all_violations ${clause}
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
           (helmetless_count + red_light_count + overspeed_count)::bigint AS violations, lane,
           overspeed_count::bigint AS speed_violations,
           helmetless_count::bigint AS helmet_violations,
           0::bigint AS tripling_violations,
           red_light_count::bigint AS red_light_violations,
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
      `WITH speed_entries AS (
         SELECT
           CASE
             WHEN speed BETWEEN 0  AND 20  THEN '0-20'
             WHEN speed BETWEEN 21 AND 40  THEN '21-40'
             WHEN speed BETWEEN 41 AND 60  THEN '41-60'
             WHEN speed BETWEEN 61 AND 80  THEN '61-80'
             WHEN speed BETWEEN 81 AND 100 THEN '81-100'
             WHEN speed > 100              THEN '100+'
             ELSE NULL
           END AS bucket,
           1::bigint AS count,
           detected_at,
           signal_code
         FROM vehicle_logs
         WHERE speed IS NOT NULL
         UNION ALL
         SELECT
           bucket_entry.key AS bucket,
           bucket_entry.value::bigint AS count,
           observation.captured_at AS detected_at,
           observation.signal_code
         FROM surveillance_observations observation
         CROSS JOIN LATERAL jsonb_each_text(observation.speed_buckets) AS bucket_entry(key, value)
       )
       SELECT
         COALESCE(SUM(CASE WHEN bucket = '0-20'   THEN count ELSE 0 END), 0) AS "0-20",
         COALESCE(SUM(CASE WHEN bucket = '21-40'  THEN count ELSE 0 END), 0) AS "21-40",
         COALESCE(SUM(CASE WHEN bucket = '41-60'  THEN count ELSE 0 END), 0) AS "41-60",
         COALESCE(SUM(CASE WHEN bucket = '61-80'  THEN count ELSE 0 END), 0) AS "61-80",
         COALESCE(SUM(CASE WHEN bucket = '81-100' THEN count ELSE 0 END), 0) AS "81-100",
         COALESCE(SUM(CASE WHEN bucket = '100+'   THEN count ELSE 0 END), 0) AS "100+"
       FROM speed_entries ${clause}`,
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
        SELECT
          1::bigint AS vehicles,
          CASE WHEN speed > 60
            OR (vehicle_type = 'Bike' AND helmet_status = FALSE)
            OR red_light_cross = TRUE
            OR (vehicle_type = 'Bike' AND tripling = TRUE)
          THEN 1::bigint ELSE 0::bigint END AS violations,
          CASE WHEN vehicle_type = 'Bike' AND helmet_status = FALSE THEN 1::bigint ELSE 0::bigint END AS helmetless,
          CASE WHEN vehicle_type = 'Bike' AND tripling = TRUE THEN 1::bigint ELSE 0::bigint END AS tripling,
          CASE WHEN red_light_cross = TRUE THEN 1::bigint ELSE 0::bigint END AS red_light_cross,
          signal_code
        FROM vehicle_logs
        UNION ALL
        SELECT
          new_vehicle_count::bigint AS vehicles,
          (helmetless_count + red_light_count + overspeed_count)::bigint AS violations,
          helmetless_count::bigint AS helmetless,
          0::bigint AS tripling,
          red_light_count::bigint AS red_light_cross,
          signal_code
        FROM surveillance_observations
      )
      SELECT
        COALESCE(SUM(vehicles), 0) AS total,
        COALESCE(SUM(violations), 0) AS violations,
        COALESCE(SUM(helmetless), 0) AS helmetless,
        COALESCE(SUM(tripling), 0) AS tripling,
        COALESCE(SUM(red_light_cross), 0) AS "redLightCross",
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

    const { rows } = await pool.query<{ location: string; violations: string; severity: Severity }>(
      `WITH violation_events AS (
         SELECT location, 1::bigint AS violation_count, detected_at, signal_code
         FROM vehicle_logs
         WHERE speed > 60
            OR (vehicle_type = 'Bike' AND helmet_status = FALSE)
            OR red_light_cross = TRUE
            OR (vehicle_type = 'Bike' AND tripling = TRUE)
         UNION ALL
         SELECT
           COALESCE(signal_code, 'Camera ' || lane::text) AS location,
           (helmetless_count + red_light_count + overspeed_count)::bigint AS violation_count,
           captured_at AS detected_at,
           signal_code
         FROM surveillance_observations
         WHERE helmetless_count > 0 OR red_light_count > 0 OR overspeed_count > 0
       ),
       grouped AS (
         SELECT location, SUM(violation_count) AS violations
         FROM violation_events
         ${clause}
         GROUP BY location
       )
       SELECT
         location,
         violations,
         CASE
           WHEN violations > 10 THEN 'high'
           WHEN violations > 4  THEN 'medium'
           ELSE 'low'
         END AS severity
       FROM grouped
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
