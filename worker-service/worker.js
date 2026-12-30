import Redis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379/0';
const STATS_CHANNEL = process.env.STATS_CHANNEL || 'simulation:stats';
const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://ml-service:8000';
const BACKEND_SERVICE_URL = process.env.BACKEND_SERVICE_URL || 'http://backend:3001';
const POLL_MS = Number(process.env.TRAFFIC_POLL_MS || 500);
const SURVEILLANCE_STREAM = 'surveillance:ingest';
const SURVEILLANCE_GROUP = 'surveillance-persistence';
const SURVEILLANCE_CHANNEL = 'surveillance:updates';
const SURVEILLANCE_CONSUMER = `worker-${process.env.HOSTNAME || process.pid}`;

const redis = new Redis(REDIS_URL);
// A dedicated connection is required because XREADGROUP BLOCK holds its socket.
const streamRedis = new Redis(REDIS_URL);
let lastPayload = '';
let pollInProgress = false;
let surveillanceLoopRunning = false;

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

async function ensureSurveillanceGroup() {
  try {
    await streamRedis.xgroup('CREATE', SURVEILLANCE_STREAM, SURVEILLANCE_GROUP, '0', 'MKSTREAM');
  } catch (err) {
    if (!String(err?.message || err).includes('BUSYGROUP')) throw err;
  }
}

function parseObservationFields(fields) {
  const result = {};
  for (let index = 0; index < fields.length; index += 2) {
    result[fields[index]] = fields[index + 1];
  }
  if (!result.payload) throw new Error('Surveillance stream entry has no payload.');
  return JSON.parse(result.payload);
}

async function publishObservation(entryId, fields) {
  const observation = parseObservationFields(fields);
  const response = await fetch(`${BACKEND_SERVICE_URL.replace(/\/$/, '')}/api/internal/surveillance/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(observation),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    if (response.status === 400) {
      console.error(`Dropping invalid surveillance event ${entryId}: ${detail.slice(0, 300)}`);
      await streamRedis.xack(SURVEILLANCE_STREAM, SURVEILLANCE_GROUP, entryId);
      return;
    }
    throw new Error(`Backend surveillance ingest returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const message = JSON.stringify(observation);
  await redis.set(`surveillance:latest:${observation.partition}`, message, 'EX', 30);
  await redis.publish(SURVEILLANCE_CHANNEL, message);
  await streamRedis.xack(SURVEILLANCE_STREAM, SURVEILLANCE_GROUP, entryId);
}

async function processSurveillanceEntries(entries) {
  for (const [entryId, fields] of entries || []) {
    try {
      await publishObservation(entryId, fields);
    } catch (err) {
      // Leave failed entries pending; XAUTOCLAIM retries after the visibility timeout.
      console.error(`Surveillance event ${entryId} will retry:`, err.message);
    }
  }
}

async function consumeSurveillance() {
  if (surveillanceLoopRunning) return;
  surveillanceLoopRunning = true;
  console.log(`Worker consuming ${SURVEILLANCE_STREAM} -> backend and ${SURVEILLANCE_CHANNEL}`);
  while (true) {
    try {
      await ensureSurveillanceGroup();
      const claimed = await streamRedis.xautoclaim(
        SURVEILLANCE_STREAM,
        SURVEILLANCE_GROUP,
        SURVEILLANCE_CONSUMER,
        '30000',
        '0-0',
        'COUNT',
        10
      );
      await processSurveillanceEntries(claimed?.[1]);

      const response = await streamRedis.xreadgroup(
        'GROUP', SURVEILLANCE_GROUP, SURVEILLANCE_CONSUMER,
        'COUNT', 10,
        'BLOCK', 3000,
        'STREAMS', SURVEILLANCE_STREAM, '>'
      );
      await processSurveillanceEntries(response?.[0]?.[1]);
    } catch (err) {
      console.error('Surveillance consumer error; retrying:', err.message);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
}

consumeSurveillance();
