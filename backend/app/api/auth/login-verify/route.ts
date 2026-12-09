
import { NextRequest, NextResponse } from 'next/server'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'

import { UserModel } from '@/src/models/user.model'
import { PasskeyModel } from '@/src/models/passkey.model'
import {
  getChallenge,
  clearChallenge,
} from '@/src/lib/challenge-store'
import { createSession } from '@/src/services/session.service'
import { withDbRetry } from '@/src/lib/db-retry'
import { authErrorResponse } from '@/src/lib/auth-api-response'
import { ensurePool } from '@/src/config/db'

import {
  TURNSTILE_GATE_COOKIE,
  verifyTurnstileGateCookie,
} from '@/src/lib/turnstileGate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function getClientIp(req: Request): string | undefined {
  const forwarded = req.headers.get('x-forwarded-for')

  if (forwarded) {
    return forwarded.split(',')[0]?.trim()
  }

  return (
    req.headers.get('cf-connecting-ip') ??
    req.headers.get('x-real-ip') ??
    undefined
  )
}

function normalizeRoles(
  roles: string[] | null | undefined,
  role?: string | null
): string[] {
  if (Array.isArray(roles) && roles.length > 0) {
    return roles
      .map((r) => String(r).trim())
      .filter(Boolean)
  }

  if (role && String(role).trim()) {
    return [String(role).trim()]
  }

  return ['User']
}

export async function POST(req: NextRequest) {
  try {
    // 1. Validate CAPTCHA verification cookie.
    const gateCookie = req.cookies.get(TURNSTILE_GATE_COOKIE)?.value

    if (!verifyTurnstileGateCookie(gateCookie)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Security verification expired. Please return to /verify and try again.',
        },
        {
          status: 403,
          headers: {
            'Cache-Control': 'no-store',
          },
        }
      )
    }

    // 2. Read authentication request.
    const body = await req.json().catch(() => null)

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { error: 'Invalid authentication request' },
        { status: 400 }
      )
    }

    const userId =
      'userId' in body && typeof body.userId === 'string'
        ? body.userId.trim()
        : ''

    const cred =
      'cred' in body
        ? body.cred
        : null

    if (!userId) {
      return NextResponse.json(
        { error: 'User id is required' },
        { status: 400 }
      )
    }

    if (!cred || typeof cred !== 'object') {
      return NextResponse.json(
        { error: 'Authentication credential is required' },
        { status: 400 }
      )
    }

    // 3. Initialize database connection.
    await ensurePool()

    const origin =
      process.env.WEBAUTHN_ORIGIN ||
      'http://localhost:3000'

    const rpid =
      process.env.WEBAUTHN_RPID ||
      'localhost'

    // 4. Find user.
    const user = await withDbRetry(
      () => UserModel.findById(userId),
      {
        label: 'loginVerify.findUser',
      }
    )

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      )
    }

    // 5. Find registered passkey.
    const passkey = await withDbRetry(
      () => PasskeyModel.findByUserId(userId),
      {
        label: 'loginVerify.findPasskey',
      }
    )

    if (!passkey) {
      return NextResponse.json(
        { error: 'No fingerprint registered' },
        { status: 400 }
      )
    }

    // 6. Retrieve stored WebAuthn challenge.
    const challenge = await withDbRetry(
      () => getChallenge(userId),
      {
        label: 'loginVerify.getChallenge',
      }
    )

    if (!challenge) {
      return NextResponse.json(
        { error: 'Challenge expired' },
        { status: 400 }
      )
    }

    // 7. Verify WebAuthn authentication response.
    const result = await verifyAuthenticationResponse({
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpid,
      response: cred,
      credential: passkey,
    })

    if (!result.verified) {
      return NextResponse.json(
        { error: 'Fingerprint authentication failed' },
        { status: 401 }
      )
    }

    // 8. Update passkey counter.
    if (result.authenticationInfo?.newCounter !== undefined) {
      await withDbRetry(
        () =>
          PasskeyModel.updateCounter(
            passkey.id,
            result.authenticationInfo.newCounter
          ),
        {
          label: 'loginVerify.updateCounter',
        }
      )
    }

    // 9. Get registered passkey label.
    const passkeyLabel = await withDbRetry(
      () => PasskeyModel.findLabelByUserId(userId),
      {
        label: 'loginVerify.findPasskeyLabel',
      }
    )

    // 10. Normalize user roles.
    const roles = normalizeRoles(
      user.roles,
      user.role
    )

    // 11. Create authenticated session.
    const session = await withDbRetry(
      () =>
        createSession({
          userId,
          username: user.username,
          roles,
          passkeyLabel,
          ipAddress: getClientIp(req),
          location: user.location_path || 'India',
        }),
      {
        label: 'loginVerify.createSession',
      }
    )

    // 12. Clear used WebAuthn challenge.
    await withDbRetry(
      () => clearChallenge(userId),
      {
        label: 'loginVerify.clearChallenge',
      }
    )

    // 13. Return authenticated user session.
    return NextResponse.json(
      {
        success: true,
        userId,
        username: user.username,
        roles,
        sessionId: session.sessionId,
        location: user.location_path || 'India',
        loginAt: session.loginAt,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    )
  } catch (err) {
    return authErrorResponse(err, 'Login verify error')
  }
}
