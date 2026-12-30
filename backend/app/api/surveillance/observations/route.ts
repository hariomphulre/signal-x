import { NextRequest, NextResponse } from 'next/server';
import { SurveillanceModel } from '@/src/models/surveillance.model';
import { getSession } from '@/src/services/session.service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const sessionId = request.headers.get('x-session-id')?.trim();
  if (!sessionId || !(await getSession(sessionId))) {
    return NextResponse.json({ error: 'An active session is required.' }, { status: 401 });
  }
  try {
    const requestedLimit = Number(request.nextUrl.searchParams.get('limit') || 50);
    const data = await SurveillanceModel.getRecent(requestedLimit);
    return NextResponse.json({ data, total: data.length });
  } catch (error) {
    console.error('Surveillance observations query failed:', error);
    return NextResponse.json({ error: 'Unable to load surveillance observations.' }, { status: 500 });
  }
}
