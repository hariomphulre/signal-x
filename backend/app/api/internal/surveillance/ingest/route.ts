import { NextRequest, NextResponse } from 'next/server';
import { SurveillanceModel } from '@/src/models/surveillance.model';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const observation = await SurveillanceModel.ingest(await request.json());
    return NextResponse.json({ accepted: true, eventId: observation.eventId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Surveillance event could not be stored.';
    const status = message.includes('invalid') || message.includes('must be') ? 400 : 500;
    console.error('Surveillance ingest failed:', error);
    return NextResponse.json({ error: message }, { status });
  }
}
