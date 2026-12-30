import { NextRequest } from 'next/server';
import { getAccidentStats } from '@/src/controllers/Accident.controller';
import { handleRequest } from '@/app/lib/handler-adapter';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return handleRequest(request, getAccidentStats);
}
