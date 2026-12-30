import { Request, Response, NextFunction } from 'express';
import { AnalyticsModel } from '../models/analytics.model';
import { getRedis, CACHE_TTL } from '../config/redis';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<void>;

// Generic cache wrapper for analytics queries
const cacheWrapper =
  (
    fn: (q: Record<string, string>) => Promise<unknown>,
    cacheKeyFn: (q: Record<string, string>) => string,
    ttl: number = CACHE_TTL.analytics
  ): Handler =>
  async (req, res, next) => {
    try {
      const redis = getRedis();
      const query = req.query as Record<string, string>;
      const cacheKey = cacheKeyFn(query);
      // Junction-scoped surveillance data changes continuously. Keep a very
      // short shared cache window so concurrent dashboards stay fresh without
      // forcing every connected device to run the same aggregates at once.
      const cacheTtl = query.signalCode ? 1 : ttl;

      // Try to get from cache first
      if (redis) {
        try {
          const cached = await redis.get(cacheKey);
          if (cached) {
            console.log(`✅ Cache HIT: ${cacheKey}`);
            res.json(JSON.parse(cached));
            return;
          }
        } catch (cacheErr) {
          console.warn('⚠️ Cache read error:', (cacheErr as Error).message);
          // Fall through to DB query
        }
      }

      // Fetch from database
      const result = await fn(req.query as Record<string, string>);

      // Cache the result
      if (redis) {
        try {
          await redis.setex(cacheKey, cacheTtl, JSON.stringify(result));
          console.log(`💾 Cache SET: ${cacheKey} (TTL: ${cacheTtl}s)`);
        } catch (cacheErr) {
          console.warn('⚠️ Cache write error:', (cacheErr as Error).message);
          // Still return the result even if cache write fails
        }
      }

      res.json(result);
    } catch (err) {
      next(err);
    }
  };

// Cache key generators
const violationsCacheKey = (q: Record<string, string>) =>
  `analytics:violations:${q.signalCode || 'all'}:${q.from || 'all'}:${q.to || 'all'}`;

const vehicleTypesCacheKey = (q: Record<string, string>) =>
  `analytics:vehicleTypes:${q.signalCode || 'all'}:${q.from || 'all'}:${q.to || 'all'}`;

const hourlyTrafficCacheKey = (q: Record<string, string>) =>
  `analytics:hourlyTraffic:${q.signalCode || 'all'}:${q.from || 'all'}:${q.to || 'all'}`;

const speedDistribCacheKey = (q: Record<string, string>) =>
  `analytics:speedDistrib:${q.signalCode || 'all'}:${q.from || 'all'}:${q.to || 'all'}`;

const hotspotsCacheKey = (q: Record<string, string>) =>
  `analytics:hotspots:${q.signalCode || 'all'}:${q.from || 'all'}:${q.to || 'all'}`;

// Cached analytics endpoints
export const getViolations = cacheWrapper(
  (q) => AnalyticsModel.getViolations(q),
  violationsCacheKey,
  CACHE_TTL.analytics
);

export const getVehicleTypes = cacheWrapper(
  (q) => AnalyticsModel.getVehicleTypes(q),
  vehicleTypesCacheKey,
  CACHE_TTL.analytics
);

export const getHourlyTraffic = cacheWrapper(
  (q) => AnalyticsModel.getHourlyTraffic(q),
  hourlyTrafficCacheKey,
  CACHE_TTL.analytics
);

export const getSpeedDistrib = cacheWrapper(
  (q) => AnalyticsModel.getSpeedDistribution(q),
  speedDistribCacheKey,
  CACHE_TTL.analytics
);

export const getHotspots = cacheWrapper(
  (q) => AnalyticsModel.getHotspots(q),
  hotspotsCacheKey,
  CACHE_TTL.analytics
);

// Stats endpoint - with cache (slightly longer TTL as stats change less frequently)
export const getStats: Handler = async (req, res, next) => {
  try {
    const redis = getRedis();
    const query = req.query as Record<string, string>;
    const cacheKey = `analytics:stats:${query.signalCode || 'all'}`;
    const cacheTtl = query.signalCode ? 1 : CACHE_TTL.stats;

    // Try cache first
    if (redis) {
      try {
        const cached = await redis.get(cacheKey);
        if (cached) {
          console.log('✅ Cache HIT: stats');
          res.json(JSON.parse(cached));
          return;
        }
      } catch (cacheErr) {
        console.warn('⚠️ Cache read error:', (cacheErr as Error).message);
      }
    }

    // Fetch from database
    const result = await AnalyticsModel.getStats(query);

    // Cache it for 2 minutes (stats change less frequently)
    if (redis) {
      try {
        await redis.setex(cacheKey, cacheTtl, JSON.stringify(result));
        console.log(`💾 Cache SET: stats (TTL: ${cacheTtl}s)`);
      } catch (cacheErr) {
        console.warn('⚠️ Cache write error:', (cacheErr as Error).message);
      }
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
};
