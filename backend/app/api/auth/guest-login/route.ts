import { NextRequest, NextResponse } from 'next/server'

import { UserModel } from '@/src/models/user.model'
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

export async function POST(req: NextRequest) {
  try {
    // 1. Read the signed CAPTCHA verification cookie.
    const gateCookie = req.cookies.get(TURNSTILE_GATE_COOKIE)?.value

    // 2. Validate CAPTCHA proof before any database operations.
    if (!gateCookie || !verifyTurnstileGateCookie(gateCookie)) {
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

    // 3. Initialize database connection.
    await ensurePool()

    // 4. Create guest account/session.
    const { user, session, roles } = await withDbRetry(
      async () => {
        const guest = await UserModel.ensureGuest()

        const guestRoles =
          Array.isArray(guest.roles) && guest.roles.length > 0
            ? guest.roles
            : guest.role
              ? [guest.role]
              : ['User']

        const guestSession = await createSession({
          userId: guest.id,
          username: guest.username,
          roles: guestRoles,
          passkeyLabel: 'Guest',
          ipAddress: getClientIp(req),
          location: guest.location_path || 'India',
        })

        return {
          user: guest,
          session: guestSession,
          roles: guestRoles,
        }
      },
      {
        label: 'guest.login',
        attempts: 2,
      }
    )

    // 5. Return authenticated guest session.
    return NextResponse.json(
      {
        success: true,
        userId: user.id,
        username: user.username,
        roles,
        sessionId: session.sessionId,
        location: user.location_path || 'India',
        loginAt: session.loginAt,
        isGuest: true,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    )
  } catch (err) {
    return authErrorResponse(err, 'Guest login error')
  }
}