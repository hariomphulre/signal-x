import { NextResponse } from 'next/server'

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000'

export async function POST() {
  try {
    const response = await fetch(`${ML_SERVICE_URL}/simulation/resume`, {
      method: 'POST',
      cache: 'no-store',
    })
    const payload = await response.json()
    if (!response.ok) {
      return NextResponse.json(payload, { status: response.status })
    }
    const status = payload?.status || {}
    for (const key of ['1', '2', '3', '4']) {
      const partition = status[key] || { running: false, streamReady: false }
      if (partition.streamReady) {
        partition.streamUrl = `/streams/partition${key}/index.m3u8`
      } else {
        delete partition.streamUrl
      }
      status[key] = partition
    }
    return NextResponse.json({ ...payload, status })
  } catch (error) {
    return NextResponse.json({ error: 'Unable to resume simulation', details: String(error) }, { status: 500 })
  }
}
