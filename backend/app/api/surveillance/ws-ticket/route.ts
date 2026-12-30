import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getRedis } from '@/src/config/redis';
import { getSession } from '@/src/services/session.service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const sessionId = request.headers.get('x-session-id')?.trim();
  if (!sessionId || sessionId.length > 128) {
    return NextResponse.json({ error: 'An active session is required.' }, { status: 401 });
  }

  try {
    const session = await getSession(sessionId);
    if (!session) return NextResponse.json({ error: 'Session is inactive.' }, { status: 401 });
    const redis = getRedis();
    if (!redis) return NextResponse.json({ error: 'Realtime service is unavailable.' }, { status: 503 });

    const ticket = randomBytes(32).toString('base64url');
    await redis.set(`surveillance:ws-ticket:${ticket}`, session.userId, 'EX', 30, 'NX');
    return NextResponse.json({ ticket, expiresIn: 30 }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Surveillance WebSocket ticket issue failed:', error);
    return NextResponse.json({ error: 'Unable to authorize the live surveillance connection.' }, { status: 503 });
  }
}
