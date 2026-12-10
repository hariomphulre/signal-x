import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import { UserModel } from '@/src/models/user.model'
import { createSession, endSessions } from '@/src/services/session.service'
import {
  hashOpaqueToken,
  parseDesktopQrLoginCookie,
  QR_LOGIN_COOKIE,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function getClientIp(request: Request): string | undefined {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0]?.trim()
  return request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? undefined
}

function clearCookie(response: NextResponse) {
  response.cookies.set({
    name: QR_LOGIN_COOKIE,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/auth/qr-login',
    maxAge: 0,
  })
  return response
}

export async function POST(request: NextRequest) {
  const parsed = parseDesktopQrLoginCookie(request.cookies.get(QR_LOGIN_COOKIE)?.value)
  if (!parsed) {
    return NextResponse.json({ error: 'QR Login session not found.' }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  const userId = typeof body?.userId === 'string' ? body.userId.trim() : ''
  if (!userId || userId.length > 50 || userId === 'user_guest') {
    return NextResponse.json({ error: 'Select a valid linked Signal-X account.' }, { status: 400 })
  }

  const desktopTokenHash = hashOpaqueToken(parsed.token)
  let claimed = false
  let createdSessionId: string | null = null

  try {
    // This database update atomically verifies the selected user is linked to
    // the authenticator and moves the transaction to `completing`.
    claimed = await QrLoginModel.claimAccountSelection({
      transactionId: parsed.transactionId,
      desktopTokenHash,
      userId,
    })

    if (!claimed) {
      return NextResponse.json(
        { error: 'This account is not linked to the verified mobile authenticator, or the QR request expired.' },
        { status: 409 }
      )
    }

    const user = await UserModel.findById(userId)
    if (!user || user.id === 'user_guest') {
      await QrLoginModel.releaseCompletionClaim(parsed.transactionId, desktopTokenHash)
      claimed = false
      return NextResponse.json({ error: 'Selected Signal-X account is unavailable.' }, { status: 404 })
    }

    const roles = Array.isArray(user.roles) && user.roles.length > 0
      ? user.roles
      : [user.role || 'User']

    const session = await createSession({
      userId: user.id,
      username: user.username,
      roles,
      passkeyLabel: 'QR Login',
      ipAddress: getClientIp(request),
      location: user.location_path || 'India',
    })
    createdSessionId = session.sessionId

    const completed = await QrLoginModel.completeTransaction(
      parsed.transactionId,
      desktopTokenHash
    )

    if (!completed) {
      await endSessions([session.sessionId]).catch(() => 0)
      createdSessionId = null
      await QrLoginModel.releaseCompletionClaim(parsed.transactionId, desktopTokenHash)
      claimed = false
      return NextResponse.json({ error: 'Unable to finalize QR Login. Please try again.' }, { status: 409 })
    }

    const response = NextResponse.json(
      {
        success: true,
        sessionId: session.sessionId,
        userId: user.id,
        username: user.username,
        roles,
        location: user.location_path || 'India',
        loginAt: session.loginAt,
        isGuest: false,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )

    return clearCookie(response)
  } catch (error) {
    if (createdSessionId) {
      await endSessions([createdSessionId]).catch(() => 0)
    }
    if (claimed) {
      await QrLoginModel.releaseCompletionClaim(parsed.transactionId, desktopTokenHash).catch(() => false)
    }
    console.error('QR Login completion failed:', error)
    return NextResponse.json(
      { error: 'Unable to complete QR Login.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
