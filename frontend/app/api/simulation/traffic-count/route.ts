import { NextRequest, NextResponse } from 'next/server'

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000'

export async function POST(request: NextRequest) {
  try {
    const payload = await request.json()
    const token = request.cookies.get('signalx_onnx_run')?.value
    if (!token) {
      return NextResponse.json({ detail: 'No active browser ONNX run.' }, { status: 401 })
    }
    const response = await fetch(`${ML_SERVICE_URL}/simulation/traffic-count`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        partition: payload.partition,
        count: payload.count,
        vehicleTypes: payload.vehicleTypes,
        trackerSessionId: payload.trackerSessionId,
        trackedVehicleTotals: payload.trackedVehicleTotals,
        newVehicleCount: payload.newVehicleCount,
        newVehicleTypes: payload.newVehicleTypes,
        helmetlessCount: payload.helmetlessCount,
        redLightCount: payload.redLightCount,
        overspeedCount: payload.overspeedCount,
        speedBuckets: payload.speedBuckets,
        avgSpeed: payload.avgSpeed,
        accidentCount: payload.accidentCount,
        accidentConfidence: payload.accidentConfidence,
        ambulanceCount: payload.ambulanceCount,
        ambulanceConfidence: payload.ambulanceConfidence,
      }),
      cache: 'no-store',
    })
    const data = await response.json().catch(() => ({}))
    return NextResponse.json(data, { status: response.status })
  } catch (error) {
    return NextResponse.json(
      { detail: 'Unable to send browser ONNX traffic counts.', error: String(error) },
      { status: 502 }
    )
  }
}
