import http from 'http';
import { WebSocketServer } from 'ws';
import Redis from 'ioredis';

const PORT = Number(process.env.PORT || 8080);
const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379/0';
const STATS_CHANNEL = process.env.STATS_CHANNEL || 'simulation:stats';

const redisClient = new Redis(REDIS_URL);
const redisSub = new Redis(REDIS_URL);
const clients = new Set();

function broadcast(text) {
  for (const ws of clients) {
    if (ws.readyState === ws.OPEN) {
      ws.send(text);
    }
  }
}

const server = http.createServer();
const wss = new WebSocketServer({ server, path: '/ws/analytics' });

wss.on('connection', (ws) => {
  clients.add(ws);
  redisClient.get('simulation:latest_stats').then((snapshot) => {
    if (snapshot && ws.readyState === ws.OPEN) ws.send(snapshot);
  }).catch((err) => {
    console.error('Redis traffic snapshot read failed:', err.message);
  });
  ws.on('close', () => clients.delete(ws));
});

redisSub.subscribe(STATS_CHANNEL, (err) => {
  if (err) console.error('Redis subscribe failed:', err.message);
  else console.log(`Subscribed to ${STATS_CHANNEL}`);
});

redisSub.on('message', (_channel, message) => {
  if (message) broadcast(String(message));
});

server.listen(PORT, () => {
  console.log(`WebSocket service listening on :${PORT} (path /ws/analytics)`);
});
