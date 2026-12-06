import { NextRequest, NextResponse } from 'next/server'
import { createTurnstileGateCookie, TURNSTILE_GATE_COOKIE, TURNSTILE_GATE_TTL_SECONDS } from '@/lib/turnstileGate'

export const dynamic = 'force-dynamic'

function jsonWithRay(body: object, requestRayId: string | null, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: requestRayId ? { 'X-Ray-ID': requestRayId } : undefined,
  })
}

type TurnstileOutcome = {
  success: boolean
  rayId: string | null
  errorCodes: string[]
  status: number
  error?: string
}

type TurnstileVerificationState = typeof globalThis & {
  __turnstilePending?: Map<string, Promise<TurnstileOutcome>>
  __turnstileSuccessful?: Map<string, number>
}

const verificationState = globalThis as TurnstileVerificationState
const pendingVerifications = verificationState.__turnstilePending ??= new Map()
const successfulVerifications = verificationState.__turnstileSuccessful ??= new Map()

function pruneSuccessfulVerifications(now = Date.now()) {
  for (const [token, expiresAt] of successfulVerifications) {
    if (expiresAt <= now) successfulVerifications.delete(token)
  }
}

export async function POST(request: NextRequest) {
  const requestRayId = request.headers.get('cf-ray')?.trim() || null

  const secretKey =
    process.env.TURNSTILE_SECRET_KEY?.trim() ||
    process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim()
  if (!secretKey) {
    return jsonWithRay({ error: 'Security verification is not configured.', rayId: requestRayId }, requestRayId, 503)
  }

  let token = ''
  try {
    const body = await request.json()
    token = typeof body.token === 'string' ? body.token.trim() : ''
  } catch {
    return jsonWithRay({ error: 'Invalid verification request.', rayId: requestRayId }, requestRayId, 400)
  }

  if (!token) {
    return jsonWithRay({ error: 'Verification challenge is required.', rayId: requestRayId }, requestRayId, 400)
  }

  pruneSuccessfulVerifications()

  if (successfulVerifications.has(token)) {
    const response = jsonWithRay({ success: true, rayId: requestRayId }, requestRayId)
    response.cookies.set(TURNSTILE_GATE_COOKIE, createTurnstileGateCookie(), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: TURNSTILE_GATE_TTL_SECONDS,
    })
    return response
  }

  let verification = pendingVerifications.get(token)

  if (!verification) {
    verification = (async (): Promise<TurnstileOutcome> => {
      const form = new FormData()
      form.append('secret', secretKey)
      form.append('response', token)
      const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      if (forwardedFor) form.append('remoteip', forwardedFor)

      try {
        const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          body: form,
          cache: 'no-store',
          signal: AbortSignal.timeout(10_000),
        })

        if (!result.ok) throw new Error('Turnstile service unavailable')
        const outcome = await result.json() as {
          success?: boolean
          'ray-id'?: string
          'error-codes'?: string[]
        }

        if (outcome.success !== true) {
          return {
            success: false,
            rayId: outcome['ray-id'] ?? requestRayId,
            errorCodes: outcome['error-codes'] ?? [],
            status: 403,
            error: 'Verification failed or expired. Please try again.',
          }
        }

        return {
          success: true,
          rayId: outcome['ray-id'] ?? requestRayId,
          errorCodes: [],
          status: 200,
        }
      } catch (error) {
        console.error('Turnstile verification failed:', error)
        return {
          success: false,
          rayId: requestRayId,
          errorCodes: [],
          status: 502,
          error: 'Security verification is temporarily unavailable.',
        }
      }
    })()

    pendingVerifications.set(token, verification)
  }

  const outcome = await verification
  pendingVerifications.delete(token)

  if (!outcome.success) {
    return jsonWithRay({
      error: outcome.error,
      rayId: outcome.rayId,
      errorCodes: outcome.errorCodes,
    }, outcome.rayId, outcome.status)
  }

  successfulVerifications.set(token, Date.now() + 5 * 60 * 1000)

  const response = jsonWithRay({ success: true, rayId: outcome.rayId }, outcome.rayId)
  response.cookies.set(TURNSTILE_GATE_COOKIE, createTurnstileGateCookie(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: TURNSTILE_GATE_TTL_SECONDS,
  })
  return response
}
