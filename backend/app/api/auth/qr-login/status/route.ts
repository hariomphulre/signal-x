import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  hashOpaqueToken,
  parseDesktopQrLoginCookie,
  QR_LOGIN_COOKIE,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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

export async function GET(request: NextRequest) {
  const parsed = parseDesktopQrLoginCookie(request.cookies.get(QR_LOGIN_COOKIE)?.value)
  if (!parsed) {
    return NextResponse.json({ error: 'QR Login session not found.' }, { status: 401 })
  }

  try {
    const transaction = await QrLoginModel.findTransactionByDesktopTokenHash(
      hashOpaqueToken(parsed.token)
    )

    if (!transaction || transaction.id !== parsed.transactionId || transaction.purpose !== 'login') {
      return clearCookie(NextResponse.json({ error: 'QR Login transaction not found.' }, { status: 404 }))
    }

    const expired = transaction.expiresAt.getTime() <= Date.now()
    const status = expired && !['completed', 'cancelled', 'failed'].includes(transaction.status)
      ? 'expired'
      : transaction.status

    const response = NextResponse.json(
      {
        success: true,
        status,
        expiresAt: transaction.expiresAt.toISOString(),
        expiresInSeconds: Math.max(0, Math.ceil((transaction.expiresAt.getTime() - Date.now()) / 1000)),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )

    if (['completed', 'cancelled', 'failed', 'expired'].includes(status)) {
      clearCookie(response)
    }

    return response
  } catch (error) {
    console.error('QR Login status failed:', error)
    return NextResponse.json({ error: 'Unable to retrieve QR Login status.' }, { status: 500 })
  }
}
