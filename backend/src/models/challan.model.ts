import pool from '../config/db';
import { getRedis } from '../config/redis';
import {
  ChallanRow,
  ChallanResponse,
  ChallanStats,
  ChallanStatus,
  PaginatedResponse,
  PaginationQuery,
  VehicleChallanProfileResponse,
  VehicleChallanTypeBreakdown,
  VehicleRc,
  VehicleType,
  ViolationType,
} from '../types';

const VIOLATION_TYPES: ViolationType[] = [
  'Over Speeding',
  'No Helmet',
  'Triple Riding',
  'Red Light Violation',
];

const DEFAULT_FINE_BY_VIOLATION: Record<ViolationType, { fine: number; points: number }> = {
  'Over Speeding': { fine: 2000, points: 3 },
  'Red Light Violation': { fine: 1000, points: 2 },
  'Triple Riding': { fine: 1000, points: 2 },
  'No Helmet': { fine: 500, points: 1 },
};

const formatId = (n: number): string => `CH-${String(n).padStart(6, '0')}`;

const toIso = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString();
  const parsed = new Date(d);
  return Number.isNaN(parsed.getTime()) ? String(d) : parsed.toISOString();
};

const toDateStr = (d: Date | string | null | undefined): string | null => {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  const str = String(d);
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str : parsed.toISOString().slice(0, 10);
};

// SQL expression for live late penalty calculation if pending & due_date crossed
const EFFECTIVE_PENALTY_SQL = `
  CASE
    WHEN c.challan_status = 'pending'
      AND c.due_date IS NOT NULL
      AND c.due_date < CURRENT_DATE
    THEN GREATEST(
      COALESCE(c.penalty_amount, 0),
      ROUND(
        c.fine_amount * 0.25 +
        LEAST(GREATEST((CURRENT_DATE - c.due_date), 1) * 50, c.fine_amount * 0.50),
        2
      )
    )
    ELSE COALESCE(c.penalty_amount, 0)
  END
`;

const DAYS_OVERDUE_SQL = `
  CASE
    WHEN c.due_date IS NOT NULL AND c.challan_status = 'pending' AND c.due_date < CURRENT_DATE
      THEN (CURRENT_DATE - c.due_date)::int
    WHEN c.due_date IS NOT NULL AND c.challan_status = 'received' AND c.payment_date IS NOT NULL AND c.payment_date::date > c.due_date
      THEN (c.payment_date::date - c.due_date)::int
    ELSE 0
  END
`;

const DEADLINE_CROSSED_SQL = `
  (
    (c.challan_status = 'pending' AND c.due_date IS NOT NULL AND c.due_date < CURRENT_DATE)
    OR (c.challan_status = 'received' AND c.due_date IS NOT NULL AND c.payment_date IS NOT NULL AND c.payment_date::date > c.due_date)
    OR COALESCE(c.penalty_amount, 0) > 0
  )
`;

export interface ChallanQuery extends PaginationQuery {
  search?: string;
  status?: string;
  vehicleType?: string;
  violationType?: string;
  speeding?: string;
  helmetless?: string;
  redLight?: string;
  tripling?: string;
  overdue?: string;
  from?: string;
  to?: string;
  signalCode?: string;
  location?: string;
}

export interface CreateChallanInput {
  licenseNo: string;
  vehicleType?: VehicleType;
  ownerName?: string;
  violationType: ViolationType;
  violationDescription?: string;
  fineAmount?: number;
  penaltyPoints?: number;
  location: string;
  signalCode?: string;
  officerName?: string;
  capturedSpeed?: number;
  dueDate?: string;
  vehicleImagePath?: string;
  licensePlatePath?: string;
}

export interface UpdateChallanStatusInput {
  status: ChallanStatus;
  paymentMode?: string;
  rejectionReason?: string;
}

const parseListParam = (value?: string): string[] =>
  value
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

let schemaEnsured: Promise<void> | null = null;
let lastMemoryOverdueSync = 0;

function mapRowToChallanResponse(r: ChallanRow): ChallanResponse {
  const fineAmount = parseFloat(String(r.fine_amount ?? 0));
  const penaltyAmount = parseFloat(String(r.effective_penalty ?? r.penalty_amount ?? 0));
  const deadlineCrossed = Boolean(r.deadline_crossed) || penaltyAmount > 0;
  const daysOverdue = Number(r.days_overdue ?? 0);

  return {
    id: formatId(r.challan_id),
    challanId: r.challan_id,
    challanNumber: r.challan_number,
    dateTime: toIso(r.created_at) ?? new Date().toISOString(),
    issueDate: toDateStr(r.issue_date),
    deadline: toDateStr(r.due_date),
    location: r.location,
    signalCode: r.signal_code ?? null,
    licenseNo: r.registration_number,
    vehicleType: r.vehicle_type ?? null,
    violationType: r.violation_type,
    violationDescription: r.violation_description ?? null,
    fineAmount,
    penaltyAmount,
    totalAmount: Number((fineAmount + penaltyAmount).toFixed(2)),
    penaltyPoints: Number(r.penalty_points ?? 0),
    status: r.challan_status,
    deadlineCrossed,
    daysOverdue,
    officerName: r.officer_name ?? null,
    capturedSpeed: r.captured_speed != null ? Number(r.captured_speed) : null,
    paymentDate: r.challan_status === 'received' ? toIso(r.payment_date) : null,
    paymentMode: r.challan_status === 'received' ? (r.payment_mode ?? null) : null,
    rejectionReason: r.challan_status === 'rejected' ? (r.rejection_reason ?? null) : null,
    vehicleImagePath: r.vehicle_image_path || r.img_vehicle_path || null,
    licensePlatePath: r.license_plate_path || r.img_plate_path || null,
    ownerName: r.owner_name ?? null,
    vehicleMake: r.make ?? null,
    vehicleModel: r.model ?? null,
    vehicleYear: r.year ?? null,
    vehicleColor: r.color ?? null,
    fuelType: r.fuel_type ?? null,
    rcStatus: r.rc_status ?? null,
  };
}

function buildFilterClause(query: ChallanQuery): { where: string; values: unknown[]; nextIdx: number } {
  const conditions: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (query.search) {
    conditions.push(`(
      LPAD(c.challan_id::text, 6, '0') ILIKE $${idx}
      OR ('CH-' || LPAD(c.challan_id::text, 6, '0')) ILIKE $${idx}
      OR c.challan_number ILIKE $${idx}
      OR c.registration_number ILIKE $${idx}
      OR COALESCE(c.location, '') ILIKE $${idx}
      OR COALESCE(c.signal_code, '') ILIKE $${idx}
      OR c.violation_type ILIKE $${idx}
      OR COALESCE(v.vehicle_type, '') ILIKE $${idx}
      OR COALESCE(v.owner_name, '') ILIKE $${idx}
    )`);
    values.push(`%${query.search.trim()}%`);
    idx++;
  }

  if (query.status && query.status !== 'all') {
    if (query.status === 'overdue') {
      conditions.push(`c.challan_status = 'pending' AND c.due_date IS NOT NULL AND c.due_date < CURRENT_DATE`);
    } else if (['pending', 'received', 'rejected'].includes(query.status)) {
      conditions.push(`c.challan_status = $${idx++}`);
      values.push(query.status);
    }
  }

  if (query.overdue === 'true') {
    conditions.push(DEADLINE_CROSSED_SQL);
  }

  const vehicleTypes = parseListParam(query.vehicleType);
  if (vehicleTypes.length > 0) {
    conditions.push(`v.vehicle_type = ANY($${idx++}::text[])`);
    values.push(vehicleTypes);
  }

  const violationTypes = new Set<string>(parseListParam(query.violationType));
  if (query.speeding === 'true') violationTypes.add('Over Speeding');
  if (query.helmetless === 'true') violationTypes.add('No Helmet');
  if (query.redLight === 'true') violationTypes.add('Red Light Violation');
  if (query.tripling === 'true') violationTypes.add('Triple Riding');

  if (violationTypes.size > 0) {
    conditions.push(`c.violation_type = ANY($${idx++}::text[])`);
    values.push(Array.from(violationTypes));
  }

  if (query.from) {
    conditions.push(`c.created_at >= $${idx++}`);
    values.push(query.from);
  }

  if (query.to) {
    conditions.push(`c.created_at <= $${idx++}`);
    values.push(query.to);
  }

  if (query.signalCode) {
    conditions.push(`UPPER(COALESCE(c.signal_code, '')) = UPPER($${idx++})`);
    values.push(query.signalCode.trim());
  }

  if (query.location) {
    conditions.push(`COALESCE(c.location, '') ILIKE $${idx++}`);
    values.push(`%${query.location.trim()}%`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, values, nextIdx: idx };
}

function parseChallanIdentifier(idOrNumber: string): { challanId?: number; challanNumber?: string } {
  const trimmed = idOrNumber.trim();
  const chMatch = trimmed.match(/^CH-(\d+)$/i);
  if (chMatch) {
    return { challanId: parseInt(chMatch[1], 10) };
  }
  if (/^\d+$/.test(trimmed)) {
    return { challanId: parseInt(trimmed, 10) };
  }
  return { challanNumber: trimmed };
}

export class ChallanModel {
  static async ensureSchema(): Promise<void> {
    if (!schemaEnsured) {
      schemaEnsured = (async () => {
        try {
          await pool.query(`
            ALTER TABLE vehicle_challan_details
              ADD COLUMN IF NOT EXISTS log_id INT REFERENCES vehicle_logs(log_id) ON DELETE SET NULL,
              ADD COLUMN IF NOT EXISTS signal_code VARCHAR(30),
              ADD COLUMN IF NOT EXISTS captured_speed NUMERIC(6,2),
              ADD COLUMN IF NOT EXISTS vehicle_image_path VARCHAR(300),
              ADD COLUMN IF NOT EXISTS license_plate_path VARCHAR(300),
              ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
              ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
          `);
        } catch (err) {
          schemaEnsured = null;
          throw err;
        }
      })();
    }
    await schemaEnsured;
  }

  /**
   * Persist overdue late-fee charges into PostgreSQL for pending challans past due_date.
   * Uses a 60s Redis NX lock (or memory fallback) so repeated reads stay fast.
   */
  static async syncOverduePenalties(force = false): Promise<number> {
    await this.ensureSchema();

    const redis = getRedis();
    const lockKey = 'challans:overdue_sync_lock';

    if (!force) {
      if (redis) {
        try {
          const acquired = await redis.set(lockKey, '1', 'EX', 60, 'NX');
          if (!acquired) return 0;
        } catch {
          const now = Date.now();
          if (now - lastMemoryOverdueSync < 60_000) return 0;
          lastMemoryOverdueSync = now;
        }
      } else {
        const now = Date.now();
        if (now - lastMemoryOverdueSync < 60_000) return 0;
        lastMemoryOverdueSync = now;
      }
    }

    const result = await pool.query(`
      UPDATE vehicle_challan_details c
      SET
        penalty_amount = ROUND(
          c.fine_amount * 0.25 +
          LEAST(GREATEST((CURRENT_DATE - c.due_date), 1) * 50, c.fine_amount * 0.50),
          2
        ),
        updated_at = CURRENT_TIMESTAMP
      WHERE c.challan_status = 'pending'
        AND c.due_date IS NOT NULL
        AND c.due_date < CURRENT_DATE
        AND COALESCE(c.penalty_amount, 0) < ROUND(
          c.fine_amount * 0.25 +
          LEAST(GREATEST((CURRENT_DATE - c.due_date), 1) * 50, c.fine_amount * 0.50),
          2
        )
    `);

    const updatedCount = result.rowCount ?? 0;
    if (updatedCount > 0) {
      await this.invalidateCache();
    }
    return updatedCount;
  }

  static async invalidateCache(licenseNo?: string, challanId?: string): Promise<void> {
    const redis = getRedis();
    if (!redis) return;

    try {
      const keysToDelete: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', 'challans:*', 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length > 0) keysToDelete.push(...keys);
      } while (cursor !== '0');

      if (licenseNo) {
        keysToDelete.push(`challans:vehicle:${licenseNo.trim().toUpperCase()}`);
      }
      if (challanId) {
        keysToDelete.push(`challans:detail:${challanId}`);
      }

      if (keysToDelete.length > 0) {
        await redis.del(...Array.from(new Set(keysToDelete)));
      }
    } catch (err) {
      console.warn('⚠️ Failed to invalidate challan Redis cache:', (err as Error).message);
    }
  }

  static async getAll(query: ChallanQuery): Promise<PaginatedResponse<ChallanResponse>> {
    await this.syncOverduePenalties();

    const limit = Math.min(Math.max(parseInt(String(query.limit ?? 50), 10) || 50, 1), 100);
    const page = Math.max(parseInt(String(query.page ?? 1), 10) || 1, 1);
    const offset = (page - 1) * limit;

    const { where, values, nextIdx } = buildFilterClause(query);

    const [dataResult, countResult] = await Promise.all([
      pool.query<ChallanRow>(
        `SELECT
           c.*,
           v.vehicle_type,
           v.owner_name,
           v.make,
           v.model,
           v.year,
           v.color,
           v.fuel_type,
           v.rc_status,
           ${EFFECTIVE_PENALTY_SQL} AS effective_penalty,
           ${DAYS_OVERDUE_SQL} AS days_overdue,
           ${DEADLINE_CROSSED_SQL} AS deadline_crossed,
           img.image_path AS img_vehicle_path,
           img.license_plate_path AS img_plate_path
         FROM vehicle_challan_details c
         LEFT JOIN vehicle_rc_details v ON c.registration_number = v.registration_number
         LEFT JOIN LATERAL (
           SELECT vi.image_path, vi.license_plate_path
           FROM vehicle_images vi
           WHERE (c.log_id IS NOT NULL AND vi.log_id = c.log_id)
              OR vi.license_no = c.registration_number
           ORDER BY (CASE WHEN c.log_id IS NOT NULL AND vi.log_id = c.log_id THEN 0 ELSE 1 END),
                    ABS(EXTRACT(EPOCH FROM (vi.captured_at - c.created_at))) ASC
           LIMIT 1
         ) img ON TRUE
         ${where}
         ORDER BY c.created_at DESC, c.challan_id DESC
         LIMIT $${nextIdx} OFFSET $${nextIdx + 1}`,
        [...values, limit, offset]
      ),
      pool.query<{ count: string }>(
        `SELECT COUNT(*)
         FROM vehicle_challan_details c
         LEFT JOIN vehicle_rc_details v ON c.registration_number = v.registration_number
         ${where}`,
        values
      ),
    ]);

    return {
      data: dataResult.rows.map(mapRowToChallanResponse),
      total: parseInt(countResult.rows[0]?.count ?? '0', 10),
      page,
      limit,
    };
  }

  static async getStats(query: ChallanQuery = {}): Promise<ChallanStats> {
    await this.syncOverduePenalties();
    const { where, values } = buildFilterClause(query);

    interface StatsRow {
      total: string;
      pending: string;
      received: string;
      rejected: string;
      overdue: string;
      totalFines: string;
      totalPenalties: string;
      collectedFines: string;
      pendingFines: string;
    }

    const { rows } = await pool.query<StatsRow>(
      `SELECT
        COUNT(*) AS "total",
        SUM(CASE WHEN c.challan_status = 'pending'  THEN 1 ELSE 0 END) AS "pending",
        SUM(CASE WHEN c.challan_status = 'received' THEN 1 ELSE 0 END) AS "received",
        SUM(CASE WHEN c.challan_status = 'rejected' THEN 1 ELSE 0 END) AS "rejected",
        SUM(CASE WHEN ${DEADLINE_CROSSED_SQL} THEN 1 ELSE 0 END) AS "overdue",
        COALESCE(SUM(c.fine_amount), 0) AS "totalFines",
        COALESCE(SUM(${EFFECTIVE_PENALTY_SQL}), 0) AS "totalPenalties",
        COALESCE(SUM(CASE WHEN c.challan_status = 'received'
              THEN c.fine_amount + (${EFFECTIVE_PENALTY_SQL}) ELSE 0 END), 0) AS "collectedFines",
        COALESCE(SUM(CASE WHEN c.challan_status = 'pending'
              THEN c.fine_amount + (${EFFECTIVE_PENALTY_SQL}) ELSE 0 END), 0) AS "pendingFines"
      FROM vehicle_challan_details c
      LEFT JOIN vehicle_rc_details v ON c.registration_number = v.registration_number
      ${where}`,
      values
    );

    const r = rows[0];
    return {
      total: parseInt(r?.total ?? '0', 10),
      pending: parseInt(r?.pending ?? '0', 10),
      received: parseInt(r?.received ?? '0', 10),
      rejected: parseInt(r?.rejected ?? '0', 10),
      overdue: parseInt(r?.overdue ?? '0', 10),
      totalFines: parseFloat(r?.totalFines ?? '0'),
      totalPenalties: parseFloat(r?.totalPenalties ?? '0'),
      collectedFines: parseFloat(r?.collectedFines ?? '0'),
      pendingFines: parseFloat(r?.pendingFines ?? '0'),
    };
  }

  static async getById(idOrNumber: string): Promise<ChallanResponse | null> {
    await this.syncOverduePenalties();
    const parsed = parseChallanIdentifier(idOrNumber);

    const whereClause = parsed.challanId != null
      ? 'c.challan_id = $1'
      : 'UPPER(c.challan_number) = UPPER($1)';
    const param = parsed.challanId != null ? parsed.challanId : parsed.challanNumber;

    const { rows } = await pool.query<ChallanRow>(
      `SELECT
         c.*,
         v.vehicle_type,
         v.owner_name,
         v.make,
         v.model,
         v.year,
         v.color,
         v.fuel_type,
         v.rc_status,
         ${EFFECTIVE_PENALTY_SQL} AS effective_penalty,
         ${DAYS_OVERDUE_SQL} AS days_overdue,
         ${DEADLINE_CROSSED_SQL} AS deadline_crossed,
         img.image_path AS img_vehicle_path,
         img.license_plate_path AS img_plate_path
       FROM vehicle_challan_details c
       LEFT JOIN vehicle_rc_details v ON c.registration_number = v.registration_number
       LEFT JOIN LATERAL (
         SELECT vi.image_path, vi.license_plate_path
         FROM vehicle_images vi
         WHERE (c.log_id IS NOT NULL AND vi.log_id = c.log_id)
            OR vi.license_no = c.registration_number
         ORDER BY (CASE WHEN c.log_id IS NOT NULL AND vi.log_id = c.log_id THEN 0 ELSE 1 END),
                  ABS(EXTRACT(EPOCH FROM (vi.captured_at - c.created_at))) ASC
         LIMIT 1
       ) img ON TRUE
       WHERE ${whereClause}
       LIMIT 1`,
      [param]
    );

    if (rows.length === 0) return null;
    return mapRowToChallanResponse(rows[0]);
  }

  static async getVehicleProfile(licenseNo: string): Promise<VehicleChallanProfileResponse | null> {
    await this.syncOverduePenalties();
    const normalizedPlate = decodeURIComponent(licenseNo).trim().toUpperCase();
    if (!normalizedPlate) return null;

    const [rcResult, challansResult] = await Promise.all([
      pool.query<VehicleRc>(
        `SELECT * FROM vehicle_rc_details WHERE UPPER(registration_number) = $1 LIMIT 1`,
        [normalizedPlate]
      ),
      pool.query<ChallanRow>(
        `SELECT
           c.*,
           v.vehicle_type,
           v.owner_name,
           v.make,
           v.model,
           v.year,
           v.color,
           v.fuel_type,
           v.rc_status,
           ${EFFECTIVE_PENALTY_SQL} AS effective_penalty,
           ${DAYS_OVERDUE_SQL} AS days_overdue,
           ${DEADLINE_CROSSED_SQL} AS deadline_crossed,
           img.image_path AS img_vehicle_path,
           img.license_plate_path AS img_plate_path
         FROM vehicle_challan_details c
         LEFT JOIN vehicle_rc_details v ON c.registration_number = v.registration_number
         LEFT JOIN LATERAL (
           SELECT vi.image_path, vi.license_plate_path
           FROM vehicle_images vi
           WHERE (c.log_id IS NOT NULL AND vi.log_id = c.log_id)
              OR UPPER(vi.license_no) = UPPER(c.registration_number)
           ORDER BY (CASE WHEN c.log_id IS NOT NULL AND vi.log_id = c.log_id THEN 0 ELSE 1 END),
                    ABS(EXTRACT(EPOCH FROM (vi.captured_at - c.created_at))) ASC
           LIMIT 1
         ) img ON TRUE
         WHERE UPPER(c.registration_number) = $1
         ORDER BY c.created_at DESC, c.challan_id DESC`,
        [normalizedPlate]
      ),
    ]);

    const rc = rcResult.rows[0] ?? null;
    const challans = challansResult.rows.map(mapRowToChallanResponse);

    if (!rc && challans.length === 0) {
      return null;
    }

    const typeMap = new Map<ViolationType, VehicleChallanTypeBreakdown>();
    for (const vt of VIOLATION_TYPES) {
      typeMap.set(vt, {
        violationType: vt,
        count: 0,
        pendingCount: 0,
        paidCount: 0,
        rejectedCount: 0,
        totalAmount: 0,
      });
    }

    let pendingChallans = 0;
    let paidChallans = 0;
    let rejectedChallans = 0;
    let deadlineCrossCount = 0;
    let totalBaseFine = 0;
    let totalExtraCharges = 0;
    let totalPaidAmount = 0;
    let totalPendingAmount = 0;
    let totalPenaltyPoints = 0;

    for (const ch of challans) {
      totalBaseFine += ch.fineAmount;
      totalExtraCharges += ch.penaltyAmount;
      totalPenaltyPoints += ch.penaltyPoints;
      if (ch.deadlineCrossed) deadlineCrossCount++;

      if (ch.status === 'pending') {
        pendingChallans++;
        totalPendingAmount += ch.totalAmount;
      } else if (ch.status === 'received') {
        paidChallans++;
        totalPaidAmount += ch.totalAmount;
      } else if (ch.status === 'rejected') {
        rejectedChallans++;
      }

      const bucket = typeMap.get(ch.violationType);
      if (bucket) {
        bucket.count++;
        bucket.totalAmount += ch.totalAmount;
        if (ch.status === 'pending') bucket.pendingCount++;
        else if (ch.status === 'received') bucket.paidCount++;
        else if (ch.status === 'rejected') bucket.rejectedCount++;
      }
    }

    return {
      vehicle: {
        licenseNo: rc?.registration_number ?? normalizedPlate,
        ownerName: rc?.owner_name ?? null,
        vehicleType: rc?.vehicle_type ?? challans[0]?.vehicleType ?? null,
        make: rc?.make ?? null,
        model: rc?.model ?? null,
        year: rc?.year ?? null,
        color: rc?.color ?? null,
        fuelType: rc?.fuel_type ?? null,
        chassisNumber: rc?.chassis_number ?? null,
        engineNumber: rc?.engine_number ?? null,
        rcStatus: rc?.rc_status ?? null,
        registeredAt: rc?.registered_at ? toIso(rc.registered_at) : null,
      },
      summary: {
        totalChallans: challans.length,
        pendingChallans,
        paidChallans,
        rejectedChallans,
        deadlineCrossCount,
        totalBaseFine: Number(totalBaseFine.toFixed(2)),
        totalExtraCharges: Number(totalExtraCharges.toFixed(2)),
        totalPayable: Number((totalBaseFine + totalExtraCharges).toFixed(2)),
        totalPaidAmount: Number(totalPaidAmount.toFixed(2)),
        totalPendingAmount: Number(totalPendingAmount.toFixed(2)),
        totalPenaltyPoints,
        byViolationType: Array.from(typeMap.values()),
      },
      challans,
    };
  }

  static async create(input: CreateChallanInput): Promise<ChallanResponse> {
    await this.ensureSchema();

    const licenseNo = input.licenseNo.trim().toUpperCase();
    const violationType = input.violationType;
    const defaults = DEFAULT_FINE_BY_VIOLATION[violationType];
    if (!defaults) {
      throw new Error(`Invalid violation type: ${violationType}`);
    }

    const fineAmount =
      input.fineAmount != null && Number.isFinite(Number(input.fineAmount)) && Number(input.fineAmount) >= 0
        ? Number(input.fineAmount)
        : defaults.fine;
    const penaltyPoints =
      input.penaltyPoints != null && Number.isFinite(Number(input.penaltyPoints))
        ? Number(input.penaltyPoints)
        : defaults.points;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Ensure vehicle exists in vehicle_rc_details
      await client.query(
        `INSERT INTO vehicle_rc_details (registration_number, owner_name, vehicle_type)
         VALUES ($1, $2, $3)
         ON CONFLICT (registration_number) DO UPDATE SET
           vehicle_type = COALESCE(vehicle_rc_details.vehicle_type, EXCLUDED.vehicle_type),
           owner_name   = COALESCE(vehicle_rc_details.owner_name, EXCLUDED.owner_name)`,
        [licenseNo, input.ownerName?.trim() || null, input.vehicleType || null]
      );

      const challanNumber = `CH${String(new Date().getFullYear()).slice(-2)}${String(Math.floor(100000 + Math.random() * 900000))}`;
      const dueDate = input.dueDate?.trim() || null;

      const { rows } = await client.query<{ challan_id: number }>(
        `INSERT INTO vehicle_challan_details (
           registration_number, challan_number, violation_type, violation_description,
           fine_amount, penalty_amount, penalty_points, challan_status,
           location, signal_code, officer_name, captured_speed,
           vehicle_image_path, license_plate_path, issue_date, due_date
         ) VALUES (
           $1, $2, $3, $4,
           $5, 0, $6, 'pending',
           $7, $8, $9, $10,
           $11, $12, CURRENT_DATE, COALESCE($13::date, CURRENT_DATE + 15)
         )
         RETURNING challan_id`,
        [
          licenseNo,
          challanNumber,
          violationType,
          input.violationDescription?.trim() || null,
          fineAmount,
          penaltyPoints,
          input.location.trim(),
          input.signalCode?.trim().toUpperCase() || null,
          input.officerName?.trim() || 'Traffic Control Desk',
          input.capturedSpeed != null ? Number(input.capturedSpeed) : null,
          input.vehicleImagePath?.trim() || null,
          input.licensePlatePath?.trim() || null,
          dueDate,
        ]
      );

      await client.query('COMMIT');

      await this.invalidateCache(licenseNo);
      const created = await this.getById(String(rows[0].challan_id));
      if (!created) throw new Error('Failed to load newly created challan');
      return created;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  static async updateStatus(
    idOrNumber: string,
    payload: UpdateChallanStatusInput
  ): Promise<{ before: ChallanResponse; after: ChallanResponse } | null> {
    await this.syncOverduePenalties(true);

    const before = await this.getById(idOrNumber);
    if (!before) return null;

    if (!['pending', 'received', 'rejected'].includes(payload.status)) {
      throw new Error(`Invalid challan status: ${payload.status}`);
    }

    const parsed = parseChallanIdentifier(idOrNumber);
    const whereClause = parsed.challanId != null
      ? 'challan_id = $1'
      : 'UPPER(challan_number) = UPPER($1)';
    const param = parsed.challanId != null ? parsed.challanId : parsed.challanNumber;

    if (payload.status === 'received') {
      const paymentMode = payload.paymentMode?.trim() || 'UPI';
      await pool.query(
        `UPDATE vehicle_challan_details
         SET
           penalty_amount = $2,
           challan_status = 'received',
           payment_date   = COALESCE(payment_date, CURRENT_TIMESTAMP),
           payment_mode   = $3,
           rejection_reason = NULL,
           updated_at     = CURRENT_TIMESTAMP
         WHERE ${whereClause}`,
        [param, before.penaltyAmount, paymentMode]
      );
    } else if (payload.status === 'rejected') {
      const reason = payload.rejectionReason?.trim() || 'Contested / Rejected by authority';
      await pool.query(
        `UPDATE vehicle_challan_details
         SET
           challan_status   = 'rejected',
           rejection_reason = $2,
           payment_date     = NULL,
           payment_mode     = NULL,
           updated_at       = CURRENT_TIMESTAMP
         WHERE ${whereClause}`,
        [param, reason]
      );
    } else {
      await pool.query(
        `UPDATE vehicle_challan_details
         SET
           challan_status   = 'pending',
           payment_date     = NULL,
           payment_mode     = NULL,
           rejection_reason = NULL,
           updated_at       = CURRENT_TIMESTAMP
         WHERE ${whereClause}`,
        [param]
      );
    }

    await this.invalidateCache(before.licenseNo, before.id);
    const after = await this.getById(idOrNumber);
    if (!after) return null;

    return { before, after };
  }
}
