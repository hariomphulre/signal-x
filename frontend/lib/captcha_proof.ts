import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const CAPTCHA_PROOF_COOKIE = 'signal_x_captcha_proof'
export const CAPTCHA_PROOF_TTL_SECONDS = 10 * 60

function signingSecret(): string {
  const secret = process.env.CAPTCHA_PROOF_SECRET || process.env.TURNSTILE_SECRET_KEY
  if (!secret || secret.length < 32) {
    throw new Error('CAPTCHA_PROOF_SECRET must be configured with at least 32 characters.')
  }
  return secret
}

function signature(payload: string): string {
  return createHmac('sha256', signingSecret()).update(payload).digest('base64url')
}

export function createCaptchaProof(nowMs = Date.now()): string {
  const expiresAt = Math.floor(nowMs / 1000) + CAPTCHA_PROOF_TTL_SECONDS
  const nonce = randomBytes(18).toString('base64url')
  const payload = `${expiresAt}.${nonce}`
  return `${payload}.${signature(payload)}`
}

export function isValidCaptchaProof(proof: string | null | undefined, nowMs = Date.now()): boolean {
  if (!proof) return false
  const parts = proof.split('.')
  if (parts.length !== 3) return false
  const [expiresRaw, nonce, suppliedSignature] = parts
  const expiresAt = Number(expiresRaw)
  const now = Math.floor(nowMs / 1000)
  if (!Number.isSafeInteger(expiresAt) || !nonce || !suppliedSignature || expiresAt <= now || expiresAt > now + CAPTCHA_PROOF_TTL_SECONDS + 30) {
    return false
  }
  try {
    const expected = Buffer.from(signature(`${expiresRaw}.${nonce}`))
    const supplied = Buffer.from(suppliedSignature)
    return expected.length === supplied.length && timingSafeEqual(expected, supplied)
  } catch {
    return false
  }
}

export function readCookie(cookieHeader: string | null | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() !== cookieName) continue
    const value = part.slice(separator + 1).trim()
    try { return decodeURIComponent(value) } catch { return value }
  }
  return null
}

export function hasValidCaptchaProofCookie(cookieHeader: string | null | undefined): boolean {
  return isValidCaptchaProof(readCookie(cookieHeader, CAPTCHA_PROOF_COOKIE))
}
