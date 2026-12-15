import { Request, Response, NextFunction } from 'express';
import { ChallanModel, type ChallanQuery } from '../models/challan.model';
import { getRedis, CACHE_TTL } from '../config/redis';
import { pushChange, recordAuditFromReq } from '../services/audit.service';
import type { AuditChange } from '../models/audit.model';
import type { ChallanStatus, VehicleType, ViolationType } from '../types';

const VALID_VIOLATIONS: ViolationType[] = [
  'Over Speeding',
  'No Helmet',
  'Triple Riding',
  'Red Light Violation',
];

const VALID_VEHICLE_TYPES: VehicleType[] = ['Car', 'Bike', 'Truck', 'Bus', 'Auto'];

function stableQueryKey(prefix: string, q: Record<string, string | undefined>): string {
  const entries = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return `${prefix}:default`;
  return `${prefix}:${entries.map(([k, v]) => `${k}=${v}`).join('&')}`;
}

async function readCache<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  try {
    const cached = await redis.get(key);
    return cached ? (JSON.parse(cached) as T) : null;
  } catch (err) {
    console.warn('⚠️ Challan Redis read error:', (err as Error).message);
    return null;
  }
}

async function writeCache(key: string, ttl: number, value: unknown): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.setex(key, ttl, JSON.stringify(value));
  } catch (err) {
    console.warn('⚠️ Challan Redis write error:', (err as Error).message);
  }
}

export const getChallans = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const q = req.query as Record<string, string>;
    const cacheKey = stableQueryKey('challans:list', q);
    const cached = await readCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const result = await ChallanModel.getAll(q as ChallanQuery);
    await writeCache(cacheKey, CACHE_TTL.list, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const getChallanStats = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const q = req.query as Record<string, string>;
    const cacheKey = stableQueryKey('challans:stats', q);
    const cached = await readCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const result = await ChallanModel.getStats(q as ChallanQuery);
    await writeCache(cacheKey, CACHE_TTL.stats, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const getChallanById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = req.params?.id;
    if (!id) {
      res.status(400).json({ error: 'Challan ID is required' });
      return;
    }

    const cacheKey = `challans:detail:${id.trim().toUpperCase()}`;
    const cached = await readCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const challan = await ChallanModel.getById(id);
    if (!challan) {
      res.status(404).json({ error: 'Challan not found' });
      return;
    }

    await writeCache(cacheKey, CACHE_TTL.list, challan);
    res.json(challan);
  } catch (err) {
    next(err);
  }
};

export const getVehicleChallanProfile = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const licenseNo = req.params?.licenseNo;
    if (!licenseNo) {
      res.status(400).json({ error: 'License number is required' });
      return;
    }

    const normalized = decodeURIComponent(licenseNo).trim().toUpperCase();
    const cacheKey = `challans:vehicle:${normalized}`;
    const cached = await readCache(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const profile = await ChallanModel.getVehicleProfile(normalized);
    if (!profile) {
      res.status(404).json({ error: `No vehicle or challan records found for ${normalized}` });
      return;
    }

    await writeCache(cacheKey, CACHE_TTL.list, profile);
    res.json(profile);
  } catch (err) {
    next(err);
  }
};

export const createChallan = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const licenseNo = typeof body.licenseNo === 'string' ? body.licenseNo.trim().toUpperCase() : '';
    const violationType = typeof body.violationType === 'string' ? (body.violationType.trim() as ViolationType) : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';

    if (!licenseNo || licenseNo.length < 4) {
      res.status(400).json({ error: 'Valid licenseNo is required' });
      return;
    }
    if (!VALID_VIOLATIONS.includes(violationType as ViolationType)) {
      res.status(400).json({ error: `violationType must be one of: ${VALID_VIOLATIONS.join(', ')}` });
      return;
    }
    if (!location) {
      res.status(400).json({ error: 'location is required' });
      return;
    }

    const vehicleTypeRaw = typeof body.vehicleType === 'string' ? body.vehicleType.trim() : undefined;
    const vehicleType =
      vehicleTypeRaw && VALID_VEHICLE_TYPES.includes(vehicleTypeRaw as VehicleType)
        ? (vehicleTypeRaw as VehicleType)
        : undefined;

    const created = await ChallanModel.create({
      licenseNo,
      vehicleType,
      ownerName: typeof body.ownerName === 'string' ? body.ownerName : undefined,
      violationType: violationType as ViolationType,
      violationDescription: typeof body.violationDescription === 'string' ? body.violationDescription : undefined,
      fineAmount: body.fineAmount !== undefined && body.fineAmount !== '' ? Number(body.fineAmount) : undefined,
      penaltyPoints: body.penaltyPoints !== undefined && body.penaltyPoints !== '' ? Number(body.penaltyPoints) : undefined,
      location,
      signalCode: typeof body.signalCode === 'string' ? body.signalCode : undefined,
      officerName: typeof body.officerName === 'string' ? body.officerName : undefined,
      capturedSpeed: body.capturedSpeed !== undefined && body.capturedSpeed !== '' ? Number(body.capturedSpeed) : undefined,
      dueDate: typeof body.dueDate === 'string' ? body.dueDate : undefined,
      vehicleImagePath: typeof body.vehicleImagePath === 'string' ? body.vehicleImagePath : undefined,
      licensePlatePath: typeof body.licensePlatePath === 'string' ? body.licensePlatePath : undefined,
    });

    await recordAuditFromReq(req, {
      action: 'create',
      resourceType: 'challan',
      resourceId: created.id,
      resourceLabel: `${created.licenseNo} (${created.violationType})`,
      changes: [
        { field: 'licenseNo', from: null, to: created.licenseNo },
        { field: 'violationType', from: null, to: created.violationType },
        { field: 'fineAmount', from: null, to: String(created.fineAmount) },
        { field: 'status', from: null, to: created.status },
      ],
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
};

export const updateChallanStatus = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = req.params?.id;
    if (!id) {
      res.status(400).json({ error: 'Challan ID is required' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = typeof body.status === 'string' ? (body.status.trim() as ChallanStatus) : '';
    if (!['pending', 'received', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'status must be one of: pending, received, rejected' });
      return;
    }

    const updated = await ChallanModel.updateStatus(id, {
      status: status as ChallanStatus,
      paymentMode: typeof body.paymentMode === 'string' ? body.paymentMode : undefined,
      rejectionReason: typeof body.rejectionReason === 'string' ? body.rejectionReason : undefined,
    });

    if (!updated) {
      res.status(404).json({ error: 'Challan not found' });
      return;
    }

    const changes: AuditChange[] = [];
    pushChange(changes, 'status', updated.before.status, updated.after.status);
    pushChange(changes, 'penaltyAmount', updated.before.penaltyAmount, updated.after.penaltyAmount);
    pushChange(changes, 'paymentMode', updated.before.paymentMode, updated.after.paymentMode);
    pushChange(changes, 'rejectionReason', updated.before.rejectionReason, updated.after.rejectionReason);

    await recordAuditFromReq(req, {
      action: 'update',
      resourceType: 'challan',
      resourceId: updated.after.id,
      resourceLabel: `${updated.after.licenseNo} (${updated.after.challanNumber})`,
      changes,
    });

    res.json(updated.after);
  } catch (err) {
    next(err);
  }
};
