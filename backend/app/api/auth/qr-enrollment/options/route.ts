import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { generateRegistrationOptions } from '@simplewebauthn/server'
import { QrLoginEnrollmentModel } from '@/src/models/qr-login-enrollment.model'
import {
  createPairingCodeMac,
  hashOpaqueToken,
  QR_ENROLLMENT_CHALLENGE_TTL_SECONDS,
} from '@/src/lib/qr-login/enrollment-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const enrollmentId = typeof body?.enrollmentId === 'string' ? body.enrollmentId : ''
    const mobileToken = typeof body?.mobileToken === 'string' ? body.mobileToken : ''
    const pairingCode = typeof body?.pairingCode === 'string' ? body.pairingCode : ''

    if (!/^[0-9a-f-]{36}$/i.test(enrollmentId) || mobileToken.length < 40 || !/^\d{6}$/.test(pairingCode)) {
      return NextResponse.json({ error: 'Invalid enrollment request.' }, { status: 400 })
    }

    // Calculate the MAC only after basic input validation.
    const pairingCodeMac = createPairingCodeMac(pairingCode)
    const enrollment = await QrLoginEnrollmentModel.findForMobile(
      enrollmentId,
      hashOpaqueToken(mobileToken),
      pairingCodeMac
    )

    if (!enrollment) {
      return NextResponse.json({ error: 'Enrollment is invalid or expired. Scan a new QR code.' }, { status: 410 })
    }

    const rpID = process.env.WEBAUTHN_RPID?.trim()
    if (!rpID) {
      return NextResponse.json({ error: 'WEBAUTHN_RPID is not configured.' }, { status: 503 })
    }

    const proposedChallenge = randomBytes(32).toString('base64url')
    const challengeExpiry = new Date(Date.now() + QR_ENROLLMENT_CHALLENGE_TTL_SECONDS * 1000)

    const storedChallenge = await QrLoginEnrollmentModel.issueChallenge({
      enrollmentId,
      mobileTokenHash: hashOpaqueToken(mobileToken),
      pairingCodeMac,
      challenge: proposedChallenge,
      challengeExpiresAt: challengeExpiry,
    })

    if (!storedChallenge) {
      return NextResponse.json({ error: 'Enrollment challenge expired. Start a new enrollment.' }, { status: 410 })
    }
    const userID = new Uint8Array(enrollment.webauthnUserHandle.length)
    userID.set(enrollment.webauthnUserHandle)
    const options = await generateRegistrationOptions({
      rpName: process.env.WEBAUTHN_RPNAME || 'Signal-X',
      rpID,
      userID,
      userName: `signalx-qr-${enrollmentId}`,
      userDisplayName: 'Signal-X QR Login',
      challenge: storedChallenge.challenge,
      timeout: QR_ENROLLMENT_CHALLENGE_TTL_SECONDS * 1000,
      attestationType: 'none',
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'required',
        authenticatorAttachment: 'platform',
      },
    })

    return NextResponse.json(
      { success: true, options, pairingCode },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('QR enrollment options failed:', error)
    return NextResponse.json(
      { error: 'Unable to prepare mobile passkey registration.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
