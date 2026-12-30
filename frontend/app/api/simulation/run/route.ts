import { NextResponse } from 'next/server'

const ML_SERVICE_URL = process.env.ML_SERVICE_URL || 'http://localhost:8000'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const configuredMode = process.env.ML_INFERENCE_MODE === 'server' ? 'server' : 'browser'
    const response = await fetch(`${ML_SERVICE_URL}/simulation/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, inferenceMode: configuredMode }),
      cache: 'no-store',
    })
    const payload = await response.json()
    if (!response.ok) {
      return NextResponse.json(payload, { status: response.status })
    }
    const browserRunToken = payload?.browserRunToken
    if (configuredMode === 'browser' && (typeof browserRunToken !== 'string' || browserRunToken.length < 32)) {
      await fetch(`${ML_SERVICE_URL}/simulation/stop`, { method: 'POST', cache: 'no-store' }).catch(() => undefined)
      const failure = NextResponse.json({ error: 'Browser ONNX run token was not created.' }, { status: 502 })
      failure.cookies.set({
        name: 'signalx_onnx_run',
        value: '',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/simulation/traffic-count',
        maxAge: 0,
      })
      failure.cookies.set({ name: 'signalx_onnx_owner', value: '', httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/simulation/', maxAge: 0 })
      return failure
    }

    const wsUrl =
      process.env.NEXT_PUBLIC_WS_URL ||
      process.env.NEXT_PUBLIC_ML_WS_URL ||
      `${(process.env.NEXT_PUBLIC_ML_SERVICE_URL || ML_SERVICE_URL).replace(/^http/, 'ws').replace(/\/$/, '')}/ws/analytics`
    const status = payload?.status || {}
    for (const key of ['1', '2', '3', '4']) {
      const partition = status[key] || { running: false }
      if (partition.streamReady) {
        partition.streamUrl = `/streams/partition${key}/index.m3u8`
      } else {
        delete partition.streamUrl
      }
      status[key] = partition
    }

    const result = NextResponse.json({
      status,
      wsUrl,
      starting: payload?.starting ?? false,
      batchStartedAt: payload?.batchStartedAt,
      signalSimulationRunning: payload?.signalSimulationRunning ?? false,
      error: payload?.error ?? null,
      inferenceMode: payload?.inferenceMode ?? configuredMode,
      signalCode: payload?.signalCode ?? null,
      browserInferenceOwner: configuredMode === 'browser',
    })
    result.cookies.set({
      name: 'signalx_onnx_run',
      value: configuredMode === 'browser' ? browserRunToken : '',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/simulation/traffic-count',
      maxAge: configuredMode === 'browser' ? 24 * 60 * 60 : 0,
    })
    result.cookies.set({
      name: 'signalx_onnx_owner',
      value: configuredMode === 'browser' ? '1' : '',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/simulation/',
      maxAge: configuredMode === 'browser' ? 24 * 60 * 60 : 0,
    })
    return result
  } catch (error) {
    return NextResponse.json({ error: 'Unable to start simulation', details: String(error) }, { status: 500 })
  }
}

