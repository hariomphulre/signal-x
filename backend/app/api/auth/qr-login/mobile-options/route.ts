import { randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { generateAuthenticationOptions } from '@simplewebauthn/server'
import { QrLoginModel } from '@/src/models/qr-login.model'
import {
  hashOpaqueToken,
  pairingCodeMacMatches,
} from '@/src/lib/qr-login/login-security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const transactionId = typeof body?.transactionId === 'string' ? body.transactionId : ''
    const mobileToken = typeof body?.mobileToken === 'string' ? body.mobileToken : ''
    const pairingCode = typeof body?.pairingCode === 'string' ? body.pairingCode : ''

    if (
      !/^[0-9a-f-]{36}$/i.test(transactionId) ||
      mobileToken.length < 40 ||
      !/^\d{6}$/.test(pairingCode)
    ) {
      return NextResponse.json({ error: 'Invalid QR Login request.' }, { status: 400 })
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
      await QrLoginModel.incrementMobileAttempt(transactionId, mobileTokenHash).catch(() => null)
      return NextResponse.json({ error: 'Pairing code does not match. Check the desktop screen.' }, { status: 401 })
    }

    const rpID = process.env.WEBAUTHN_RPID?.trim()
    if (!rpID) {
      return NextResponse.json({ error: 'WEBAUTHN_RPID is not configured.' }, { status: 503 })
    }

    let challenge = transaction.challenge
    let challengeExpiresAt = transaction.challengeExpiresAt

    if (!challenge || !challengeExpiresAt) {
      const proposedChallenge = randomBytes(32).toString('base64url')
      const expiry = new Date(
        Math.min(Date.now() + 120_000, transaction.expiresAt.getTime())
      )

      const issued = await QrLoginModel.setMobileChallenge(
        transactionId,
        mobileTokenHash,
        proposedChallenge,
        expiry
      )

      if (issued) {
        challenge = proposedChallenge
        challengeExpiresAt = expiry
      } else {
        // Handle a concurrent options request: use the challenge that won the
        // database's one-time update, rather than creating another challenge.
        const refreshed = await QrLoginModel.findTransactionByMobileTokenHash(mobileTokenHash)
        challenge = refreshed?.challenge ?? null
        challengeExpiresAt = refreshed?.challengeExpiresAt ?? null
      }
    }

    if (!challenge || !challengeExpiresAt || challengeExpiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        { error: 'The mobile authentication challenge expired. Generate a new QR code.' },
        { status: 410 }
      )
    }

    const timeout = Math.max(1_000, Math.min(120_000, challengeExpiresAt.getTime() - Date.now()))
    const options = await generateAuthenticationOptions({
      rpID,
      challenge,
      timeout,
      userVerification: 'required',
      // An empty allowCredentials list requests discoverable-credential
      // authentication, so the user does not need to enter a username.
      allowCredentials: [],
    })

    return NextResponse.json(
      { success: true, options, expiresAt: challengeExpiresAt.toISOString() },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    console.error('QR Login mobile options failed:', error)
    return NextResponse.json(
      { error: 'Unable to prepare mobile passkey authentication.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
