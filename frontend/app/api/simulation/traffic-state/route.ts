import { NextResponse } from 'next/server'

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000'

export async function GET() {
  try {
    const response = await fetch(`${ML_SERVICE_URL}/traffic/state`, { cache: 'no-store' })
    const payload = await response.json()
    return NextResponse.json(payload, { status: response.status })
  } catch (error) {
    return NextResponse.json(
      { error: 'Unable to fetch traffic signal state', details: String(error) },
      { status: 500 }
    )
  }
}
