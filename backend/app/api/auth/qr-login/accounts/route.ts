import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  hashOpaqueToken,
  parseDesktopQrLoginCookie,
  QR_LOGIN_COOKIE,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
      return NextResponse.json({ error: 'QR Login transaction not found.' }, { status: 404 })
    }

    if (transaction.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'QR Login request expired.' }, { status: 410 })
    }

    if (transaction.status !== 'mobile_verified' || !transaction.authenticatorId) {
      return NextResponse.json({ error: 'Verify the mobile device before selecting an account.' }, { status: 409 })
    }

    const accounts = await QrLoginModel.getLinkedAccounts(transaction.authenticatorId)

    return NextResponse.json(
      {
        success: true,
        accounts: accounts.map((account) => ({
          userId: account.userId,
          username: account.username,
          role: account.role,
          locationScope: account.locationScope,
          locationPath: account.locationPath,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('QR Login linked accounts lookup failed:', error)
    return NextResponse.json({ error: 'Unable to load linked accounts.' }, { status: 500 })
  }
}
