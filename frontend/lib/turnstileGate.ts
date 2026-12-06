import { createHmac, timingSafeEqual } from 'node:crypto'

export const TURNSTILE_GATE_COOKIE = 'signal_x_security_verified'
export const TURNSTILE_GATE_TTL_SECONDS = 15 * 60

function getGateSecret() {
  const secret =
    process.env.TURNSTILE_GATE_SECRET?.trim() ||
    process.env.TURNSTILE_SECRET_KEY?.trim()

  if (!secret) throw new Error('TURNSTILE_GATE_SECRET or TURNSTILE_SECRET_KEY is not configured')
  return secret
}

export function createTurnstileGateCookie(requestTime = Date.now()) {
  const nonce = globalThis.crypto?.randomUUID?.() || `${requestTime}-${Math.random().toString(36).slice(2)}`
  const expires = Math.floor(requestTime / 1000) + TURNSTILE_GATE_TTL_SECONDS
  const payload = `v1.${expires}.${nonce}`
  const signature = createHmac('sha256', getGateSecret()).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

export function verifyTurnstileGateCookie(cookieValue: string | undefined, now = Date.now()) {
  if (!cookieValue) return false

  const parts = cookieValue.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') return false

  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`
  const expires = Number(parts[1])
  if (!Number.isFinite(expires) || expires <= Math.floor(now / 1000)) return false

  let signature: Buffer
  let expected: Buffer
  try {
    signature = Buffer.from(parts[3], 'base64url')
    expected = Buffer.from(createHmac('sha256', getGateSecret()).update(payload).digest('base64url'), 'base64url')
  } catch {
    return false
  }

  return signature.length === expected.length && timingSafeEqual(signature, expected)
}
