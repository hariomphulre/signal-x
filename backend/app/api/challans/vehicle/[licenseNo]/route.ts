import { NextRequest } from 'next/server';
import { getVehicleChallanProfile } from '@/src/controllers/Challan.controller';
import { handleRequest } from '@/app/lib/handler-adapter';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ licenseNo: string }> }
) {
  const { licenseNo } = await params;
  return handleRequest(request, getVehicleChallanProfile, { licenseNo });
}
