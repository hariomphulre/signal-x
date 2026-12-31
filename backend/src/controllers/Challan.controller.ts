
import { Request, Response, NextFunction } from 'express'
import { ChallanModel, type ChallanQuery } from '../models/challan.model'
import { getRedis, CACHE_TTL } from '../config/redis'
import { pushChange, recordAuditFromReq } from '../services/audit.service'
import type { AuditChange } from '../models/audit.model'
import type { ChallanStatus, VehicleType, ViolationType } from '../types'

const VALID_VIOLATIONS: ViolationType[] = [
  'Over Speeding',
  'No Helmet',
  'Triple Riding',
  'Red Light Violation',
]

const VALID_VEHICLE_TYPES: VehicleType[] = [
  'Car',
  'Bike',
  'Truck',
  'Bus',
  'Auto',
]

const VALID_CHALLAN_STATUSES: ChallanStatus[] = [
  'pending',
  'received',
  'rejected',
]

/**
 * Normalize an Express route parameter.
 *
 * Express route parameters may be typed as string | string[]
 * depending on the installed Express type definitions.
 */
function getSingleRouteParam(
  req: Request,
  name: string
): string | null {
  const value: unknown = req.params?.[name]

  const rawValue = Array.isArray(value)
    ? value[0]
    : value

  if (typeof rawValue !== 'string') {
    return null
  }

  const normalized = rawValue.trim()

  return normalized.length > 0 ? normalized : null
}

/**
 * Convert Express query parameters into a safe scalar string record.
 * Nested query objects are ignored.
 */
function normalizeQuery(
  query: Request['query']
): Record<string, string | undefined> {
  const normalized: Record<string, string | undefined> = {}

  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string') {
      normalized[key] = value.trim()
      continue
    }

    if (
      Array.isArray(value) &&
      typeof value[0] === 'string'
    ) {
      normalized[key] = value[0].trim()
    }
  }

  return normalized
}

/**
 * Build deterministic Redis cache keys.
 */
function stableQueryKey(
  prefix: string,
  query: Record<string, string | undefined>
): string {
  const entries = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== '')
    .sort(([a], [b]) => a.localeCompare(b))

  if (entries.length === 0) {
    return `${prefix}:default`
  }

  return `${prefix}:${entries
    .map(([key, value]) =>
      `${encodeURIComponent(key)}=${encodeURIComponent(value ?? '')}`
    )
    .join('&')}`
}

/**
 * Read Redis cache.
 * Database remains the source of truth.
 */
async function readCache<T>(key: string): Promise<T | null> {
  const redis = getRedis()

  if (!redis) return null

  try {
    const cached = await redis.get(key)

    return cached ? (JSON.parse(cached) as T) : null
  } catch (err) {
    console.warn(
      '⚠️ Challan Redis read error:',
      (err as Error).message
    )

    return null
  }
}

/**
 * Write Redis cache.
 */
async function writeCache(
  key: string,
  ttl: number,
  value: unknown
): Promise<void> {
  const redis = getRedis()

  if (!redis) return

  try {
    await redis.setex(
      key,
      ttl,
      JSON.stringify(value)
    )
  } catch (err) {
    console.warn(
      '⚠️ Challan Redis write error:',
      (err as Error).message
    )
  }
}

/**
 * Invalidate all challan-related cache entries.
 *
 * SCAN is used instead of KEYS to avoid blocking Redis
 * when the database contains many cached records.
 */
async function invalidateChallanCaches(): Promise<void> {
  const redis = getRedis()

  if (!redis) return

  try {
    let cursor = '0'

    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        'MATCH',
        'challans:*',
        'COUNT',
        200
      )

      cursor = nextCursor

      if (keys.length > 0) {
        await redis.del(...keys)
      }
    } while (cursor !== '0')
  } catch (err) {
    console.warn(
      '⚠️ Challan Redis invalidation error:',
      (err as Error).message
    )
  }
}

/**
 * GET /api/challans
 *
 * List challans with pagination, search and status filtering.
 */
export const getChallans = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = normalizeQuery(req.query)

    if (
      query.status &&
      query.status !== 'all' &&
      query.status !== 'overdue' &&
      !VALID_CHALLAN_STATUSES.includes(
        query.status as ChallanStatus
      )
    ) {
      res.status(400).json({
        error: 'Invalid challan status.',
      })
      return
    }

    const cacheKey = stableQueryKey(
      'challans:list',
      query
    )

    const cached = await readCache(cacheKey)

    if (cached) {
      res.json(cached)
      return
    }

    const result = await ChallanModel.getAll(
      query as ChallanQuery
    )

    await writeCache(
      cacheKey,
      CACHE_TTL.list,
      result
    )

    res.json(result)
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/challans/stats
 *
 * Get challan summary statistics.
 */
export const getChallanStats = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const query = normalizeQuery(req.query)

    const cacheKey = stableQueryKey(
      'challans:stats',
      query
    )

    const cached = await readCache(cacheKey)

    if (cached) {
      res.json(cached)
      return
    }

    const result = await ChallanModel.getStats(
      query as ChallanQuery
    )

    await writeCache(
      cacheKey,
      CACHE_TTL.stats,
      result
    )

    res.json(result)
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/challans/:id
 *
 * Retrieve an individual challan.
 */
export const getChallanById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = getSingleRouteParam(req, 'id')

    if (!id) {
      res.status(400).json({
        error: 'Challan ID is required.',
      })
      return
    }

    const normalizedId = id.toUpperCase()

    const cacheKey = `challans:detail:${normalizedId}`

    const cached = await readCache(cacheKey)

    if (cached) {
      res.json(cached)
      return
    }

    const challan = await ChallanModel.getById(id)

    if (!challan) {
      res.status(404).json({
        error: 'Challan not found.',
      })
      return
    }

    await writeCache(
      cacheKey,
      CACHE_TTL.list,
      challan
    )

    res.json(challan)
  } catch (err) {
    next(err)
  }
}

/**
 * GET /api/challans/vehicle/:licenseNo
 *
 * Retrieve complete challan history for a vehicle.
 */
export const getVehicleChallanProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const licenseNo = getSingleRouteParam(
      req,
      'licenseNo'
    )

    if (!licenseNo) {
      res.status(400).json({
        error: 'License number is required.',
      })
      return
    }

    // Express already decodes route parameters.
    // Avoid decoding twice because malformed percent sequences
    // can otherwise throw URIError.
    const normalized = licenseNo.toUpperCase()

    if (
      normalized.length < 4 ||
      normalized.length > 20
    ) {
      res.status(400).json({
        error: 'Invalid vehicle registration number.',
      })
      return
    }

    const cacheKey = `challans:vehicle:${normalized}`

    const cached = await readCache(cacheKey)

    if (cached) {
      res.json(cached)
      return
    }

    const profile = await ChallanModel.getVehicleProfile(
      normalized
    )

    if (!profile) {
      res.status(404).json({
        error: 'No vehicle or challan records found for this registration number.',
      })
      return
    }

    await writeCache(
      cacheKey,
      CACHE_TTL.list,
      profile
    )

    res.json(profile)
  } catch (err) {
    next(err)
  }
}

/**
 * POST /api/challans
 *
 * Create a challan.
 */
export const createChallan = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>

    const licenseNo =
      typeof body.licenseNo === 'string'
        ? body.licenseNo.trim().toUpperCase()
        : ''

    const violationType =
      typeof body.violationType === 'string'
        ? body.violationType.trim() as ViolationType
        : ''

    const location =
      typeof body.location === 'string'
        ? body.location.trim()
        : ''

    if (
      !licenseNo ||
      licenseNo.length < 4 ||
      licenseNo.length > 20
    ) {
      res.status(400).json({
        error: 'Valid licenseNo is required.',
      })
      return
    }

    if (
      !VALID_VIOLATIONS.includes(
        violationType as ViolationType
      )
    ) {
      res.status(400).json({
        error: `violationType must be one of: ${VALID_VIOLATIONS.join(', ')}`,
      })
      return
    }

    if (!location) {
      res.status(400).json({
        error: 'Location is required.',
      })
      return
    }

    const vehicleTypeRaw =
      typeof body.vehicleType === 'string'
        ? body.vehicleType.trim()
        : undefined

    const vehicleType =
      vehicleTypeRaw &&
      VALID_VEHICLE_TYPES.includes(
        vehicleTypeRaw as VehicleType
      )
        ? vehicleTypeRaw as VehicleType
        : undefined

    const fineAmount =
      body.fineAmount !== undefined &&
      body.fineAmount !== ''
        ? Number(body.fineAmount)
        : undefined

    const penaltyPoints =
      body.penaltyPoints !== undefined &&
      body.penaltyPoints !== ''
        ? Number(body.penaltyPoints)
        : undefined

    if (
      fineAmount !== undefined &&
      (!Number.isFinite(fineAmount) || fineAmount < 0)
    ) {
      res.status(400).json({
        error: 'Fine amount must be a valid non-negative number.',
      })
      return
    }

    if (
      penaltyPoints !== undefined &&
      (!Number.isInteger(penaltyPoints) || penaltyPoints < 0)
    ) {
      res.status(400).json({
        error: 'Penalty points must be a non-negative integer.',
      })
      return
    }

    const created = await ChallanModel.create({
      licenseNo,
      vehicleType,
      ownerName:
        typeof body.ownerName === 'string'
          ? body.ownerName.trim()
          : undefined,
      violationType: violationType as ViolationType,
      violationDescription:
        typeof body.violationDescription === 'string'
          ? body.violationDescription.trim()
          : undefined,
      fineAmount,
      penaltyPoints,
      location,
      signalCode:
        typeof body.signalCode === 'string'
          ? body.signalCode.trim()
          : undefined,
      officerName:
        typeof body.officerName === 'string'
          ? body.officerName.trim()
          : undefined,
      capturedSpeed:
        body.capturedSpeed !== undefined &&
        body.capturedSpeed !== ''
          ? Number(body.capturedSpeed)
          : undefined,
      dueDate:
        typeof body.dueDate === 'string'
          ? body.dueDate
          : undefined,
      vehicleImagePath:
        typeof body.vehicleImagePath === 'string'
          ? body.vehicleImagePath
          : undefined,
      licensePlatePath:
        typeof body.licensePlatePath === 'string'
          ? body.licensePlatePath
          : undefined,
    })

    await recordAuditFromReq(req, {
      action: 'create',
      resourceType: 'challan',
      resourceId: created.id,
      resourceLabel: `${created.licenseNo} (${created.violationType})`,
      changes: [
        {
          field: 'licenseNo',
          from: null,
          to: created.licenseNo,
        },
        {
          field: 'violationType',
          from: null,
          to: created.violationType,
        },
        {
          field: 'fineAmount',
          from: null,
          to: String(created.fineAmount),
        },
        {
          field: 'status',
          from: null,
          to: created.status,
        },
      ],
    })

    // A newly created challan changes list, statistics,
    // individual records and vehicle history.
    await invalidateChallanCaches()

    res.status(201).json(created)
  } catch (err) {
    next(err)
  }
}

/**
 * PATCH /api/challans/:id/status
 *
 * Update challan payment/rejection status.
 */
export const updateChallanStatus = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = getSingleRouteParam(req, 'id')

    if (!id) {
      res.status(400).json({
        error: 'Challan ID is required.',
      })
      return
    }

    const body = (req.body ?? {}) as Record<string, unknown>

    const status =
      typeof body.status === 'string'
        ? body.status.trim() as ChallanStatus
        : ''

    if (
      !VALID_CHALLAN_STATUSES.includes(
        status as ChallanStatus
      )
    ) {
      res.status(400).json({
        error: 'Status must be one of: pending, received, rejected.',
      })
      return
    }

    const updated = await ChallanModel.updateStatus(id, {
      status: status as ChallanStatus,
      paymentMode:
        typeof body.paymentMode === 'string'
          ? body.paymentMode.trim()
          : undefined,
      rejectionReason:
        typeof body.rejectionReason === 'string'
          ? body.rejectionReason.trim()
          : undefined,
    })

    if (!updated) {
      res.status(404).json({
        error: 'Challan not found.',
      })
      return
    }

    const changes: AuditChange[] = []

    pushChange(
      changes,
      'status',
      updated.before.status,
      updated.after.status
    )

    pushChange(
      changes,
      'penaltyAmount',
      updated.before.penaltyAmount,
      updated.after.penaltyAmount
    )

    pushChange(
      changes,
      'paymentMode',
      updated.before.paymentMode,
      updated.after.paymentMode
    )

    pushChange(
      changes,
      'rejectionReason',
      updated.before.rejectionReason,
      updated.after.rejectionReason
    )

    await recordAuditFromReq(req, {
      action: 'update',
      resourceType: 'challan',
      resourceId: updated.after.id,
      resourceLabel: `${updated.after.licenseNo} (${updated.after.challanNumber})`,
      changes,
    })

    // Status/payment changes affect list totals, stats,
    // individual challan details and vehicle history.
    await invalidateChallanCaches()

    res.json(updated.after)
  } catch (err) {
    next(err)
  }
}
