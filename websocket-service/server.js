import http from 'http';
import { WebSocketServer } from 'ws';
import Redis from 'ioredis';

const PORT = Number(process.env.PORT || 8080);
const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379/0';
const STATS_CHANNEL = process.env.STATS_CHANNEL || 'simulation:stats';
const SURVEILLANCE_CHANNEL = 'surveillance:updates';

const redisClient = new Redis(REDIS_URL);
const redisSub = new Redis(REDIS_URL);
const analyticsClients = new Set();
const surveillanceClients = new Set();

function broadcast(clients, text) {
  for (const ws of clients) {
    if (ws.readyState === ws.OPEN) {
      try {
        ws.send(text);
      } catch (err) {
        console.warn('WebSocket send failed:', err.message);
      }
    }
  }
}

const server = http.createServer();
const analyticsWss = new WebSocketServer({ server, path: '/ws/analytics' });
const surveillanceWss = new WebSocketServer({ server, path: '/ws/surveillance' });

analyticsWss.on('connection', (ws) => {
  analyticsClients.add(ws);
  redisClient.get('simulation:latest_stats').then((snapshot) => {
    if (snapshot && ws.readyState === ws.OPEN) ws.send(snapshot);
  }).catch((err) => {
    console.error('Redis traffic snapshot read failed:', err.message);
  });
  ws.on('close', () => analyticsClients.delete(ws));
});

surveillanceWss.on('connection', (ws, request) => {
  const requestUrl = new URL(request.url || '/ws/surveillance', 'http://localhost');
  const ticket = requestUrl.searchParams.get('ticket');
  if (!ticket || ticket.length > 128) {
    ws.close(4401, 'Sign in is required');
    return;
  }

  redisClient.getdel(`surveillance:ws-ticket:${ticket}`).then((userId) => {
    if (!userId) {
      ws.close(4401, 'Surveillance ticket expired');
      return;
    }
    if (ws.readyState !== ws.OPEN) return;
    surveillanceClients.add(ws);
    const keys = [1, 2, 3, 4].map((lane) => `surveillance:latest:${lane}`);
    return redisClient.mget(...keys).then((snapshots) => {
      if (ws.readyState !== ws.OPEN) return;
      const lanes = snapshots.filter(Boolean).map((snapshot) => JSON.parse(snapshot));
      ws.send(JSON.stringify({ type: 'surveillance.snapshot', lanes }));
    });
  }).catch((err) => {
    console.error('Surveillance WebSocket authorization or snapshot failed:', err.message);
    ws.close(1011, 'Realtime service unavailable');
  });
  ws.on('close', () => surveillanceClients.delete(ws));
});

redisSub.subscribe(STATS_CHANNEL, SURVEILLANCE_CHANNEL, (err) => {
  if (err) console.error('Redis subscribe failed:', err.message);
  else console.log(`Subscribed to ${STATS_CHANNEL} and ${SURVEILLANCE_CHANNEL}`);
});

redisSub.on('message', (channel, message) => {
  if (!message) return;
  if (channel === STATS_CHANNEL) broadcast(analyticsClients, String(message));
  if (channel === SURVEILLANCE_CHANNEL) broadcast(surveillanceClients, String(message));
});

server.listen(PORT, () => {
  console.log(`WebSocket service listening on :${PORT} (paths /ws/analytics, /ws/surveillance)`);
});
