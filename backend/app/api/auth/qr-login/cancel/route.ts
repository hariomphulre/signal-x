import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  hashOpaqueToken,
  parseDesktopQrLoginCookie,
  QR_LOGIN_COOKIE,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const parsed = parseDesktopQrLoginCookie(request.cookies.get(QR_LOGIN_COOKIE)?.value)
  if (!parsed) {
    return NextResponse.json({ success: true, cancelled: false }, { headers: { 'Cache-Control': 'no-store' } })
  }

  try {
    const cancelled = await QrLoginModel.cancelTransaction(
      parsed.transactionId,
      hashOpaqueToken(parsed.token)
    )
    const response = NextResponse.json(
      { success: true, cancelled },
      { headers: { 'Cache-Control': 'no-store' } }
    )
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
  } catch (error) {
    console.error('QR Login cancellation failed:', error)
    return NextResponse.json({ error: 'Unable to cancel QR Login.' }, { status: 500 })
  }
}
