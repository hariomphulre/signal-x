import { NextResponse } from 'next/server'

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000'

export async function POST() {
  try {
    const response = await fetch(`${ML_SERVICE_URL}/simulation/stop`, {
      method: 'POST',
      cache: 'no-store',
    })
    const payload = await response.json()
    if (!response.ok) {
      return NextResponse.json(payload, { status: response.status })
    }
    const result = NextResponse.json(payload)
    result.cookies.set({
      name: 'signalx_onnx_run',
      value: '',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/simulation/traffic-count',
      maxAge: 0,
    })
    result.cookies.set({ name: 'signalx_onnx_owner', value: '', httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/simulation/', maxAge: 0 })
    return result
  } catch (error) {
    return NextResponse.json({ error: 'Unable to stop simulation', details: String(error) }, { status: 500 })
  }
}

