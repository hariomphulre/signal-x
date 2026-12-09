import { NextRequest, NextResponse } from 'next/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import { QrLoginEnrollmentModel } from '@/src/models/qr-login-enrollment.model'
import {
  hashOpaqueToken,
  parseDesktopEnrollmentCookie,
  QR_ENROLLMENT_COOKIE,
} from '@/src/lib/qr-login/enrollment-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const parsed = parseDesktopEnrollmentCookie(
    request.cookies.get(QR_ENROLLMENT_COOKIE)?.value
  )

  if (!parsed) {
    return NextResponse.json({ error: 'Enrollment session not found.' }, { status: 401 })
  }

  try {
    const desktopTokenHash = hashOpaqueToken(parsed.token)
    const enrollment = await QrLoginEnrollmentModel.findForDesktop(
      parsed.enrollmentId,
      desktopTokenHash
    )

    if (!enrollment) {
      return NextResponse.json({ error: 'Enrollment not found.' }, { status: 404 })
    }

    const cancelled = await QrLoginEnrollmentModel.cancelForDesktop(
      parsed.enrollmentId,
      desktopTokenHash
    )

    if (cancelled) {
      await QrLoginModel.deleteUnregisteredAuthenticator(
        enrollment.authenticatorId,
        enrollment.userId
      ).catch(() => false)
    }

    const response = NextResponse.json({ success: true, cancelled })
    response.cookies.set({
      name: QR_ENROLLMENT_COOKIE,
      value: '',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/auth/qr-enrollment',
      maxAge: 0,
    })
    return response
  } catch (error) {
    console.error('QR enrollment cancellation failed:', error)
    return NextResponse.json({ error: 'Unable to cancel enrollment.' }, { status: 500 })
  }
}
