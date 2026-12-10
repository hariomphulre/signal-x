import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  buildMobileQrLoginUrl,
  createPairingCodeMac,
  generateOpaqueToken,
  generatePairingCode,
  hashOpaqueToken,
  QR_LOGIN_COOKIE,
  QR_LOGIN_TTL_SECONDS,
} from '@/src/lib/qr-login/login-security'
import {
  TURNSTILE_GATE_COOKIE,
  verifyTurnstileGateCookie,
} from '@/src/lib/turnstileGate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    // Direct QR login is another public login method, so it must pass the
    // same CAPTCHA gate as the existing passkey login.
    const gateCookie = request.cookies.get(TURNSTILE_GATE_COOKIE)?.value
    if (!verifyTurnstileGateCookie(gateCookie)) {
      return NextResponse.json(
        { success: false, error: 'Security verification expired. Return to /verify and try again.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      )
    }

    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim()
    if (!publicOrigin) {
      return NextResponse.json(
        { error: 'PUBLIC_ORIGIN is not configured.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      )
    }

    const transactionId = randomUUID()
    const mobileToken = generateOpaqueToken()
    const desktopToken = generateOpaqueToken()
    const pairingCode = generatePairingCode()
    const expiresAt = new Date(Date.now() + QR_LOGIN_TTL_SECONDS * 1000)

    await QrLoginModel.createTransaction({
      id: transactionId,
      purpose: 'login',
      mobileTokenHash: hashOpaqueToken(mobileToken),
      desktopTokenHash: hashOpaqueToken(desktopToken),
      pairingCodeMac: createPairingCodeMac(pairingCode),
      expiresAt,
    })

    const qrUrl = buildMobileQrLoginUrl({
      publicOrigin,
      transactionId,
      mobileToken,
      pairingCode,
    })

    const response = NextResponse.json(
      {
        success: true,
        qrUrl,
        pairingCode,
        expiresAt: expiresAt.toISOString(),
        expiresInSeconds: QR_LOGIN_TTL_SECONDS,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    )

    // The desktop token never goes to JavaScript. It is bound to this browser
    // through an HttpOnly, SameSite=Strict cookie.
    response.cookies.set({
      name: QR_LOGIN_COOKIE,
      value: `${transactionId}.${desktopToken}`,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/auth/qr-login',
      maxAge: QR_LOGIN_TTL_SECONDS,
    })

    return response
  } catch (error) {
    console.error('QR Login start failed:', error)
    return NextResponse.json(
      { error: 'Unable to start QR Login.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
