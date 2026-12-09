import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto'

export const QR_ENROLLMENT_COOKIE = 'signal_x_qr_enrollment'
export const QR_ENROLLMENT_TTL_SECONDS = 5 * 60
export const QR_ENROLLMENT_CHALLENGE_TTL_SECONDS = 120

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function generatePairingCode(): string {
  return randomInt(100000, 1000000).toString()
}

function getPairingSecret(): string {
  const secret = process.env.QR_LOGIN_PAIRING_SECRET?.trim()
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error('QR_LOGIN_PAIRING_SECRET must be configured with at least 32 bytes')
  }
  return secret
}

export function createPairingCodeMac(code: string): string {
  if (!/^\d{6}$/.test(code)) throw new Error('Invalid QR pairing code')
  return createHmac('sha256', getPairingSecret()).update(code).digest('hex')
}

export function pairingCodeMacMatches(code: string, expectedMac: string): boolean {
  try {
    const actual = Buffer.from(createPairingCodeMac(code), 'hex')
    const expected = Buffer.from(expectedMac, 'hex')
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

export function parseDesktopEnrollmentCookie(value: string | undefined): {
  enrollmentId: string
  token: string
} | null {
  if (!value || value.length > 256) return null
  const separator = value.indexOf('.')
  if (separator < 1) return null
  const enrollmentId = value.slice(0, separator)
  const token = value.slice(separator + 1)
  if (!/^[0-9a-f-]{36}$/i.test(enrollmentId)) return null
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null
  return { enrollmentId, token }
}

export function buildMobileEnrollmentUrl(input: {
  publicOrigin: string
  enrollmentId: string
  mobileToken: string
  pairingCode: string
}): string {
  const origin = new URL(input.publicOrigin)
  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') {
    throw new Error('QR enrollment requires HTTPS')
  }
  const url = new URL('/qr-login/enroll', origin)
  // Credentials are kept in the URL fragment, never sent in HTTP requests/referrers.
  url.hash = new URLSearchParams({
    enrollment: input.enrollmentId,
    token: input.mobileToken,
    code: input.pairingCode,
  }).toString()
  return url.toString()
}
