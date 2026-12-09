import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import { QrLoginEnrollmentModel } from '@/src/models/qr-login-enrollment.model'
import { getAuthenticatedQrEnrollmentUser } from '@/src/lib/qr-login/require-user-session'
import {
  buildMobileEnrollmentUrl,
  createPairingCodeMac,
  generateOpaqueToken,
  generatePairingCode,
  hashOpaqueToken,
  QR_ENROLLMENT_COOKIE,
  QR_ENROLLMENT_TTL_SECONDS,
} from '@/src/lib/qr-login/enrollment-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let authenticatorId: string | null = null
  let ownerId: string | null = null

  try {
    const user = await getAuthenticatedQrEnrollmentUser(request)
    if (!user) {
      return NextResponse.json(
        { error: 'Authentication required. Sign in to a non-guest account first.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      )
    }

    ownerId = user.id
    const body = await request.json().catch(() => ({}))
    const label = typeof body.label === 'string' ? body.label.trim() : 'Signal-X Mobile'
    if (!label || label.length > 100) {
      return NextResponse.json({ error: 'Label must contain 1 to 100 characters.' }, { status: 400 })
    }

    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim()
    if (!publicOrigin) {
      return NextResponse.json({ error: 'PUBLIC_ORIGIN is not configured.' }, { status: 503 })
    }

    const authenticator = await QrLoginModel.createAuthenticator(user.id, label)
    authenticatorId = authenticator.id

    const enrollmentId = randomUUID()
    const mobileToken = generateOpaqueToken()
    const desktopToken = generateOpaqueToken()
    const pairingCode = generatePairingCode()
    const expiresAt = new Date(Date.now() + QR_ENROLLMENT_TTL_SECONDS * 1000)

    await QrLoginEnrollmentModel.create({
      id: enrollmentId,
      authenticatorId: authenticator.id,
      userId: user.id,
      mobileTokenHash: hashOpaqueToken(mobileToken),
      desktopTokenHash: hashOpaqueToken(desktopToken),
      pairingCodeMac: createPairingCodeMac(pairingCode),
      expiresAt,
    })

    const qrUrl = buildMobileEnrollmentUrl({
      publicOrigin,
      enrollmentId,
      mobileToken,
      pairingCode,
    })

    const response = NextResponse.json(
      {
        success: true,
        enrollmentId,
        qrUrl,
        pairingCode,
        expiresAt: expiresAt.toISOString(),
        expiresInSeconds: QR_ENROLLMENT_TTL_SECONDS,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    )

    response.cookies.set({
      name: QR_ENROLLMENT_COOKIE,
      value: `${enrollmentId}.${desktopToken}`,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/auth/qr-enrollment',
      maxAge: QR_ENROLLMENT_TTL_SECONDS,
    })

    return response
  } catch (error) {
    if (authenticatorId && ownerId) {
      await QrLoginModel.deleteUnregisteredAuthenticator(authenticatorId, ownerId).catch(() => false)
    }
    console.error('QR enrollment start failed:', error)
    return NextResponse.json(
      { error: 'Unable to start QR authenticator enrollment.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
