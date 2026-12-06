import { NextRequest, NextResponse } from 'next/server'
import { TURNSTILE_GATE_COOKIE, verifyTurnstileGateCookie } from '@/lib/turnstileGate'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const value = request.cookies.get(TURNSTILE_GATE_COOKIE)?.value
  return NextResponse.json(
    { verified: verifyTurnstileGateCookie(value) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
