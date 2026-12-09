import { NextRequest, NextResponse } from 'next/server'
import { verifyRegistrationResponse } from '@simplewebauthn/server'
import { QrLoginEnrollmentModel } from '@/src/models/qr-login-enrollment.model'
import {
  createPairingCodeMac,
  hashOpaqueToken,
} from '@/src/lib/qr-login/enrollment-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  let enrollmentId = ''
  let mobileToken = ''
  let pairingCode = ''

  try {
    const body = await request.json().catch(() => null)
    enrollmentId = typeof body?.enrollmentId === 'string' ? body.enrollmentId : ''
    mobileToken = typeof body?.mobileToken === 'string' ? body.mobileToken : ''
    pairingCode = typeof body?.pairingCode === 'string' ? body.pairingCode : ''
    const registrationResponse = body?.registrationResponse

    if (
      !/^[0-9a-f-]{36}$/i.test(enrollmentId) ||
      mobileToken.length < 40 ||
      !/^\d{6}$/.test(pairingCode) ||
      !registrationResponse || typeof registrationResponse !== 'object'
    ) {
      return NextResponse.json({ error: 'Invalid registration response.' }, { status: 400 })
    }

    const mobileTokenHash = hashOpaqueToken(mobileToken)
    const pairingCodeMac = createPairingCodeMac(pairingCode)
    const enrollment = await QrLoginEnrollmentModel.findForMobile(
      enrollmentId,
      mobileTokenHash,
      pairingCodeMac
    )

    if (!enrollment || !enrollment.challenge || !enrollment.challengeExpiresAt) {
      return NextResponse.json({ error: 'Enrollment challenge is missing or expired.' }, { status: 410 })
    }

    if (enrollment.challengeExpiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'Registration challenge expired. Start a new enrollment.' }, { status: 410 })
    }

    const expectedOrigin = process.env.WEBAUTHN_ORIGIN?.trim()
    const expectedRPID = process.env.WEBAUTHN_RPID?.trim()
    if (!expectedOrigin || !expectedRPID) {
      return NextResponse.json({ error: 'WebAuthn origin configuration is missing.' }, { status: 503 })
    }

    let verification
    try {
      verification = await verifyRegistrationResponse({
        response: registrationResponse as Parameters<typeof verifyRegistrationResponse>[0]['response'],
        expectedChallenge: enrollment.challenge,
        expectedOrigin,
        expectedRPID,
        requireUserVerification: true,
      })
    } catch (verificationError) {
      await QrLoginEnrollmentModel.recordFailedAttempt(
        enrollmentId,
        mobileTokenHash,
        pairingCodeMac
      ).catch(() => null)
      console.warn('QR WebAuthn registration response rejected:', verificationError)
      return NextResponse.json({ error: 'Mobile passkey registration could not be verified.' }, { status: 400 })
    }

    if (!verification.verified || !verification.registrationInfo?.userVerified) {
      await QrLoginEnrollmentModel.recordFailedAttempt(
        enrollmentId,
        mobileTokenHash,
        pairingCodeMac
      ).catch(() => null)
      return NextResponse.json({ error: 'Mobile user verification was not successful.' }, { status: 400 })
    }

    const info = verification.registrationInfo
    const credential = info.credential

    await QrLoginEnrollmentModel.completeRegistration({
      enrollmentId,
      mobileTokenHash,
      pairingCodeMac,
      userId: enrollment.userId,
      credentialId: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceType: info.credentialDeviceType,
      backedUp: info.credentialBackedUp,
    })

    return NextResponse.json(
      {
        success: true,
        enrolled: true,
        message: 'Signal-X QR Login authenticator registered successfully.',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('QR enrollment verification failed:', error)
    return NextResponse.json(
      { error: 'Unable to complete QR authenticator registration.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
