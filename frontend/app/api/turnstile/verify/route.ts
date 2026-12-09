
import { NextRequest, NextResponse } from 'next/server'
import {
  createTurnstileGateCookie,
  TURNSTILE_GATE_COOKIE,
  TURNSTILE_GATE_TTL_SECONDS,
} from '@/lib/turnstileGate'
import { resolveTurnstileSecret } from '@/lib/turnstileSecret'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify'

const TOKEN_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHED_TOKENS = 5000

type TurnstileOutcome = {
  success: boolean
  hostname: string | null
  errorCodes: string[]
  error?: string
  status: number
}

type SiteverifyResponse = {
  success?: boolean
  hostname?: string
  'error-codes'?: string[]
}

type TurnstileVerificationState = typeof globalThis & {
  __turnstilePending?: Map<string, Promise<TurnstileOutcome>>
  __turnstileSuccessful?: Map<string, number>
}

const verificationState = globalThis as TurnstileVerificationState

const pendingVerifications =
  verificationState.__turnstilePending ??= new Map()

const successfulVerifications =
  verificationState.__turnstileSuccessful ??= new Map()

function jsonWithRay(
  body: object,
  rayId: string | null,
  status = 200,
) {
  const response = NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store, max-age=0',
      ...(rayId ? { 'X-Ray-ID': rayId } : {}),
    },
  })

  return response
}

function pruneSuccessfulVerifications(now = Date.now()) {
  for (const [token, expiresAt] of successfulVerifications) {
    if (expiresAt <= now) {
      successfulVerifications.delete(token)
    }
  }

  while (successfulVerifications.size > MAX_CACHED_TOKENS) {
    const oldestToken = successfulVerifications.keys().next().value

    if (!oldestToken) break

    successfulVerifications.delete(oldestToken)
  }
}

function getExpectedHostname(request: NextRequest): string | null {
  try {
    const origin = process.env.PUBLIC_ORIGIN || request.nextUrl.origin

    return new URL(origin).hostname.toLowerCase()
  } catch {
    return null
  }
}

function createSuccessResponse(rayId: string | null) {
  let cookieValue: string

  try {
    cookieValue = createTurnstileGateCookie()
  } catch (error) {
    console.error('Failed to create Turnstile gate cookie:', error)

    return jsonWithRay(
      {
        success: false,
        error: 'Security verification is not configured correctly.',
        rayId,
      },
      rayId,
      503,
    )
  }

  const response = jsonWithRay(
    {
      success: true,
      verified: true,
      rayId,
    },
    rayId,
  )

  response.cookies.set({
    name: TURNSTILE_GATE_COOKIE,
    value: cookieValue,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: TURNSTILE_GATE_TTL_SECONDS,
  })

  return response
}

async function verifyWithCloudflare(
  token: string,
  secretKey: string,
  request: NextRequest,
  requestRayId: string | null,
): Promise<TurnstileOutcome> {
  const form = new URLSearchParams()

  form.set('secret', secretKey)
  form.set('response', token)

  const remoteIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers
      .get('x-forwarded-for')
      ?.split(',')[0]
      ?.trim()

  if (remoteIp) {
    form.set('remoteip', remoteIp)
  }

  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })

    if (!response.ok) {
      console.error(
        'Cloudflare Siteverify returned HTTP',
        response.status,
      )

      return {
        success: false,
        hostname: null,
        errorCodes: [],
        status: 502,
        error: 'Cloudflare verification service is unavailable.',
      }
    }

    const result = await response.json() as SiteverifyResponse

    if (result.success !== true) {
      return {
        success: false,
        hostname: result.hostname ?? null,
        errorCodes: result['error-codes'] ?? [],
        status: 403,
        error: 'Verification failed or expired. Please try again.',
      }
    }

    return {
      success: true,
      hostname: result.hostname ?? null,
      errorCodes: [],
      status: 200,
    }
  } catch (error) {
    console.error('Turnstile verification request failed:', error)

    return {
      success: false,
      hostname: null,
      errorCodes: [],
      status: 502,
      error: 'Security verification is temporarily unavailable.',
    }
  }
}

export async function POST(request: NextRequest) {
  const requestRayId =
    request.headers.get('cf-ray')?.trim() || null

  // 1. Resolve the server-side Cloudflare secret.
  const { secret: secretKey } = resolveTurnstileSecret()

  if (!secretKey) {
    return jsonWithRay(
      {
        error: 'Server Turnstile secret is not configured.',
        rayId: requestRayId,
      },
      requestRayId,
      503,
    )
  }

  // 2. Read and validate the submitted token.
  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonWithRay(
      {
        error: 'Invalid verification request.',
        rayId: requestRayId,
      },
      requestRayId,
      400,
    )
  }

  const token =
    typeof body === 'object' &&
    body !== null &&
    'token' in body &&
    typeof body.token === 'string'
      ? body.token.trim()
      : ''

  if (!token || token.length > 2048) {
    return jsonWithRay(
      {
        error: 'CAPTCHA token is required.',
        rayId: requestRayId,
      },
      requestRayId,
      400,
    )
  }

  // 3. Validate the expected website hostname.
  const expectedHostname = getExpectedHostname(request)

  if (!expectedHostname) {
    return jsonWithRay(
      {
        error: 'Website origin is not configured correctly.',
        rayId: requestRayId,
      },
      requestRayId,
      503,
    )
  }

  // 4. Remove expired successful token entries.
  pruneSuccessfulVerifications()

  // 5. Handle duplicate submissions of an already verified token.
  // This avoids sending the same one-time token to Cloudflare twice.
  const cachedExpiry = successfulVerifications.get(token)

  if (cachedExpiry && cachedExpiry > Date.now()) {
    return createSuccessResponse(requestRayId)
  }

  if (cachedExpiry) {
    successfulVerifications.delete(token)
  }

  // 6. Reuse an in-progress verification for concurrent duplicate calls.
  let verification = pendingVerifications.get(token)

  if (!verification) {
    verification = verifyWithCloudflare(
      token,
      secretKey,
      request,
      requestRayId,
    )

    pendingVerifications.set(token, verification)
  }

  const outcome = await verification

  // Only remove the matching pending verification.
  if (pendingVerifications.get(token) === verification) {
    pendingVerifications.delete(token)
  }

  // 7. Reject failed Cloudflare verification.
  if (!outcome.success) {
    return jsonWithRay(
      {
        success: false,
        error: outcome.error,
        rayId: requestRayId,
        errorCodes: outcome.errorCodes,
      },
      requestRayId,
      outcome.status,
    )
  }

  // 8. Ensure the challenge was completed for this website.
  if (
    !outcome.hostname ||
    outcome.hostname.toLowerCase() !== expectedHostname
  ) {
    return jsonWithRay(
      {
        success: false,
        error: 'CAPTCHA verification hostname did not match this website.',
        rayId: requestRayId,
      },
      requestRayId,
      403,
    )
  }

  // 9. Remember successful verification briefly for duplicate requests.
  successfulVerifications.set(
    token,
    Date.now() + TOKEN_CACHE_TTL_MS,
  )

  pruneSuccessfulVerifications()

  // 10. Issue the signed HttpOnly Turnstile gate cookie.
  return createSuccessResponse(requestRayId)
}
