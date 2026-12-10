import {
  generateOpaqueToken,
  hashOpaqueToken,
  generatePairingCode,
  createPairingCodeMac,
  pairingCodeMacMatches,
  parseDesktopEnrollmentCookie,
} from './enrollment-security'

export {
  generateOpaqueToken,
  hashOpaqueToken,
  generatePairingCode,
  createPairingCodeMac,
  pairingCodeMacMatches,
}

export const QR_LOGIN_COOKIE = 'signal_x_qr_login'
export const QR_LOGIN_TTL_SECONDS = 3 * 60

export function buildMobileQrLoginUrl(input: {
  publicOrigin: string
  transactionId: string
  mobileToken: string
  pairingCode: string
}): string {
  const origin = new URL(input.publicOrigin)

  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') {
    throw new Error('QR Login requires HTTPS')
  }

  const url = new URL('/qr-login/scan', origin)
  // Keep short-lived bearer material in the fragment. It is not sent in the
  // HTTP request or Referer header. The mobile page removes it immediately.
  url.hash = new URLSearchParams({
    transaction: input.transactionId,
    token: input.mobileToken,
    code: input.pairingCode,
  }).toString()

  return url.toString()
}

export function parseDesktopQrLoginCookie(value: string | undefined): {
  transactionId: string
  token: string
} | null {
  const parsed = parseDesktopEnrollmentCookie(value)
  if (!parsed) return null
  return { transactionId: parsed.enrollmentId, token: parsed.token }
}
