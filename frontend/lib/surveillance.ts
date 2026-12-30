import { readAuthSession } from '@/lib/authSession';

export interface SurveillanceObservation {
  type?: 'surveillance.observation';
  eventId: string;
  runId: string;
  partition: number;
  capturedAt: number;
  vehicleCount: number;
  vehicleTypes: Record<string, number>;
  accidentCount: number;
  accidentConfidence: number;
  ambulanceCount: number;
  ambulanceConfidence: number;
}

export async function getRecentSurveillanceObservations(limit = 50): Promise<SurveillanceObservation[]> {
  const session = readAuthSession();
  const response = await fetch(`/api/surveillance/observations?limit=${encodeURIComponent(String(limit))}`, {
    headers: session?.sessionId ? { 'X-Session-Id': session.sessionId } : undefined,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Surveillance observations returned ${response.status}.`);
  const payload = await response.json();
  return Array.isArray(payload.data) ? payload.data as SurveillanceObservation[] : [];
}
