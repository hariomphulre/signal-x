import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  hashOpaqueToken,
  pairingCodeMacMatches,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function recordFailedAttempt(transactionId: string, mobileTokenHash: string) {
  await QrLoginModel.incrementMobileAttempt(transactionId, mobileTokenHash).catch(() => null)
}

function matchesUserHandle(suppliedHandle: string, expectedHandle: Buffer): boolean {
  try {
    const supplied = Buffer.from(suppliedHandle, 'base64url')
    const expected = Buffer.from(expectedHandle)
    return supplied.length === expected.length && timingSafeEqual(supplied, expected)
  } catch {
    return false
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const transactionId = typeof body?.transactionId === 'string' ? body.transactionId : ''
    const mobileToken = typeof body?.mobileToken === 'string' ? body.mobileToken : ''
    const pairingCode = typeof body?.pairingCode === 'string' ? body.pairingCode : ''
    const assertion = body?.assertion

    if (
      !/^[0-9a-f-]{36}$/i.test(transactionId) ||
      mobileToken.length < 40 ||
      !/^\d{6}$/.test(pairingCode) ||
      !assertion || typeof assertion !== 'object' ||
      typeof assertion.id !== 'string'
    ) {
      return NextResponse.json({ error: 'Invalid mobile authentication response.' }, { status: 400 })
    }

    const mobileTokenHash = hashOpaqueToken(mobileToken)
    const transaction = await QrLoginModel.findTransactionByMobileTokenHash(mobileTokenHash)

    if (!transaction || transaction.id !== transactionId || transaction.purpose !== 'login') {
      return NextResponse.json({ error: 'QR Login request is invalid or expired.' }, { status: 410 })
    }

    if (transaction.status !== 'pending' || transaction.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'QR Login request is no longer active.' }, { status: 410 })
    }

    if (transaction.attempts >= 10) {
      return NextResponse.json({ error: 'Too many attempts. Generate a new QR code.' }, { status: 429 })
    }

    if (!transaction.pairingCodeMac || !pairingCodeMacMatches(pairingCode, transaction.pairingCodeMac)) {
      await recordFailedAttempt(transactionId, mobileTokenHash)
      return NextResponse.json({ error: 'Pairing code does not match.' }, { status: 401 })
    }

    if (!transaction.challenge || !transaction.challengeExpiresAt ||
        transaction.challengeExpiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'Mobile authentication challenge expired. Generate a new QR code.' }, { status: 410 })
    }

    // Discoverable credentials must identify the WebAuthn user handle. This
    // binds the returned credential to the QR authenticator identity in DB.
    const userHandle = assertion.response?.userHandle
    if (typeof userHandle !== 'string' || !userHandle) {
      await recordFailedAttempt(transactionId, mobileTokenHash)
      return NextResponse.json({ error: 'This device did not return a discoverable passkey identity.' }, { status: 401 })
    }

    const credential = await QrLoginModel.findActiveCredentialByCredentialId(assertion.id)
    if (!credential || !matchesUserHandle(userHandle, credential.webauthnUserHandle)) {
      await recordFailedAttempt(transactionId, mobileTokenHash)
      return NextResponse.json({ error: 'No matching QR Login authenticator was found.' }, { status: 401 })
    }

    const expectedOrigin = process.env.WEBAUTHN_ORIGIN?.trim()
    const expectedRPID = process.env.WEBAUTHN_RPID?.trim()
    if (!expectedOrigin || !expectedRPID) {
      return NextResponse.json({ error: 'WebAuthn origin configuration is missing.' }, { status: 503 })
    }

    try {
      const publicKey = new Uint8Array(credential.publicKey.length)
      publicKey.set(credential.publicKey)

      const verification = await verifyAuthenticationResponse({
        response: assertion as Parameters<typeof verifyAuthenticationResponse>[0]['response'],
        expectedChallenge: transaction.challenge,
        expectedOrigin,
        expectedRPID,
        requireUserVerification: true,
        credential: {
          id: credential.credentialId,
          publicKey,
          counter: credential.counter,
          transports: credential.transports as AuthenticatorTransport[],
        },
      })

      if (!verification.verified || !verification.authenticationInfo?.userVerified) {
        await recordFailedAttempt(transactionId, mobileTokenHash)
        return NextResponse.json({ error: 'Mobile passkey verification failed.' }, { status: 401 })
      }

      await QrLoginModel.updateCredentialAfterAuthentication(
        credential.credentialId,
        verification.authenticationInfo.newCounter
      )

      const marked = await QrLoginModel.markMobileVerified({
        transactionId,
        mobileTokenHash,
        authenticatorId: credential.authenticatorId,
        credentialId: credential.credentialId,
      })

      if (!marked) {
        return NextResponse.json({ error: 'QR Login transaction is no longer active.' }, { status: 410 })
      }
    } catch (verificationError) {
      await recordFailedAttempt(transactionId, mobileTokenHash)
      console.warn('QR Login WebAuthn assertion rejected:', verificationError)
      return NextResponse.json({ error: 'Mobile passkey verification failed.' }, { status: 401 })
    }

    return NextResponse.json(
      { success: true, verified: true, message: 'Mobile device verified. Return to your desktop.' },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('QR Login mobile verification failed:', error)
    return NextResponse.json(
      { error: 'Unable to verify the mobile passkey.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
