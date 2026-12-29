import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379/0';
const STATS_CHANNEL = process.env.STATS_CHANNEL || 'simulation:stats';
const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://ml-service:8000';
const POLL_MS = Number(process.env.TRAFFIC_POLL_MS || 500);

const redis = new Redis(REDIS_URL);
let lastPayload = '';
let pollInProgress = false;

async function publishTrafficSnapshot() {
  if (pollInProgress) return;
  pollInProgress = true;
  try {
    const response = await fetch(`${ML_SERVICE_URL.replace(/\/$/, '')}/traffic/state`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`ML traffic state returned ${response.status}`);
    const data = await response.json();
    data.ts = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify(data);
    if (payload === lastPayload) return;
    lastPayload = payload;
    await redis.set('simulation:latest_stats', payload);
    await redis.publish(STATS_CHANNEL, payload);
  } catch (err) {
    if (process.env.DEBUG === 'true') {
      console.warn('traffic publish skip:', err.message);
    }
  } finally {
    pollInProgress = false;
  }
}

console.log(`Worker polling ML traffic state -> Redis (${STATS_CHANNEL}) every ${POLL_MS}ms`);
setInterval(publishTrafficSnapshot, POLL_MS);
publishTrafficSnapshot();
