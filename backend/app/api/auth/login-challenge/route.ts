
import { NextRequest, NextResponse } from 'next/server'
import { generateAuthenticationOptions } from '@simplewebauthn/server'

import { UserModel } from '@/src/models/user.model'
import { PasskeyModel } from '@/src/models/passkey.model'
import { setChallenge } from '@/src/lib/challenge-store'
import { withDbRetry } from '@/src/lib/db-retry'
import { authErrorResponse } from '@/src/lib/auth-api-response'
import { ensurePool } from '@/src/config/db'

import {
  TURNSTILE_GATE_COOKIE,
  verifyTurnstileGateCookie,
} from '@/src/lib/turnstileGate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type LocationFilter = {
  state?: string | null
  city?: string | null
  squareId?: string | null
}

function userMatchesFilter(
  user: {
    location_scope: string
    state: string | null
    city: string | null
    square_id: string | null
  },
  filter: LocationFilter
): boolean {
  if (filter.squareId) {
    return (
      user.location_scope === 'square' &&
      user.square_id === filter.squareId
    )
  }

  if (filter.city) {
    return (
      (user.location_scope === 'city' ||
        user.location_scope === 'square') &&
      user.state === filter.state &&
      user.city === filter.city
    )
  }

  if (filter.state) {
    return (
      (user.location_scope === 'state' ||
        user.location_scope === 'city' ||
        user.location_scope === 'square') &&
      user.state === filter.state
    )
  }

  return true
}

export async function POST(req: NextRequest) {
  try {
    // 1. Validate the CAPTCHA verification cookie.
    // The actual Turnstile token was already verified at /verify.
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

    // 2. Read login request.
    const body = await req.json().catch(() => ({}))

    const username =
      typeof body.username === 'string'
        ? body.username.trim()
        : typeof body.userId === 'string'
          ? body.userId.trim()
          : ''

    if (!username) {
      return NextResponse.json(
        { error: 'Username is required' },
        { status: 400 }
      )
    }

    // 3. Initialize database connection.
    await ensurePool()

    const rpid = process.env.WEBAUTHN_RPID || 'localhost'

    // 4. Find user by username or ID.
    let user = await withDbRetry(
      () => UserModel.findByUsername(username),
      {
        label: 'login.findByUsername',
      }
    )

    if (!user) {
      user = await withDbRetry(
        () => UserModel.findById(username),
        {
          label: 'login.findById',
        }
      )
    }

    if (!user) {
      return NextResponse.json(
        { error: 'Identity not found' },
        { status: 404 }
      )
    }

    // 5. Guest accounts must use Guest Login.
    if (
      user.id === 'user_guest' ||
      user.username.toLowerCase() === 'guest'
    ) {
      return NextResponse.json(
        {
          error:
            'Guest accounts use Guest Login — fingerprint is not required',
        },
        { status: 400 }
      )
    }

    // 6. Extract location restrictions.
    const filter: LocationFilter = {
      state:
        typeof body.state === 'string' && body.state
          ? body.state
          : null,

      city:
        typeof body.city === 'string' && body.city
          ? body.city
          : null,

      squareId:
        typeof body.squareId === 'string' && body.squareId
          ? body.squareId
          : typeof body.square_id === 'string' && body.square_id
            ? body.square_id
            : null,
    }

    // 7. Validate location access.
    if (!userMatchesFilter(user, filter)) {
      return NextResponse.json(
        { error: 'Invalid identity' },
        { status: 403 }
      )
    }

    // 8. Find registered passkey.
    const passkey = await withDbRetry(
      () => PasskeyModel.findByUserId(user.id),
      {
        label: 'login.passkeyByUser',
      }
    )

    if (!passkey) {
      return NextResponse.json(
        { error: 'No fingerprint registered for this user' },
        { status: 400 }
      )
    }

    // 9. Generate WebAuthn authentication options.
    const opts = await generateAuthenticationOptions({
      rpID: rpid,
      allowCredentials: [
        {
          id: passkey.id,
          transports: passkey.transports,
        },
      ],
    })

    // 10. Store authentication challenge.
    await withDbRetry(
      () => setChallenge(user.id, opts.challenge),
      {
        label: 'login.setChallenge',
      }
    )

    // 11. Return authentication options.
    return NextResponse.json(
      {
        options: opts,
        userId: user.id,
        username: user.username,
        locationPath: user.location_path,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    )
  } catch (err) {
    return authErrorResponse(err, 'Login challenge error')
  }
}
