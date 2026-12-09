import { NextRequest, NextResponse } from 'next/server'
import { QrLoginEnrollmentModel } from '@/src/models/qr-login-enrollment.model'
import {
  hashOpaqueToken,
  parseDesktopEnrollmentCookie,
  QR_ENROLLMENT_COOKIE,
} from '@/src/lib/qr-login/enrollment-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const parsed = parseDesktopEnrollmentCookie(
    request.cookies.get(QR_ENROLLMENT_COOKIE)?.value
  )

  if (!parsed) {
    return NextResponse.json({ error: 'Enrollment session not found.' }, { status: 401 })
  }

  try {
    const enrollment = await QrLoginEnrollmentModel.findForDesktop(
      parsed.enrollmentId,
      hashOpaqueToken(parsed.token)
    )

    if (!enrollment) {
      const response = NextResponse.json({ error: 'Enrollment not found.' }, { status: 404 })
      response.cookies.delete(QR_ENROLLMENT_COOKIE)
      return response
    }

    let status = enrollment.status
    if (enrollment.expiresAt.getTime() <= Date.now() &&
        ['pending', 'options_issued'].includes(status)) {
      status = 'expired'
    }

    const response = NextResponse.json(
      {
        success: true,
        status,
        expiresAt: enrollment.expiresAt.toISOString(),
        completed: status === 'completed',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )

    if (['completed', 'cancelled', 'failed', 'expired'].includes(status)) {
      response.cookies.set({
        name: QR_ENROLLMENT_COOKIE,
        value: '',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/api/auth/qr-enrollment',
        maxAge: 0,
      })
    }

    return response
  } catch (error) {
    console.error('QR enrollment status failed:', error)
    return NextResponse.json({ error: 'Unable to retrieve enrollment status.' }, { status: 500 })
  }
}
