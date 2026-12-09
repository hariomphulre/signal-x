
import {
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

// Cookie configuration
export const TURNSTILE_GATE_COOKIE = 'signal_x_security_verified'

export const TURNSTILE_GATE_TTL_SECONDS = 15 * 60

const MIN_SECRET_BYTES = 32
const CLOCK_SKEW_SECONDS = 30

/**
 * Get the dedicated secret used to sign CAPTCHA verification cookies.
 *
 * CAPTCHA_PROOF_SECRET is preferred.
 * TURNSTILE_GATE_SECRET is supported as a backward-compatible alias.
 *
 * Never use TURNSTILE_SECRET_KEY as the cookie signing secret.
 */
function getGateSecret(): string {
  const secret =
    process.env.CAPTCHA_PROOF_SECRET?.trim() ||
    process.env.TURNSTILE_GATE_SECRET?.trim()

  if (!secret || Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new Error(
      'CAPTCHA_PROOF_SECRET must be configured with at least 32 bytes.'
    )
  }

  return secret
}

/**
 * Generate an HMAC-SHA256 signature.
 */
function signPayload(payload: string): string {
  return createHmac('sha256', getGateSecret())
    .update(payload)
    .digest('base64url')
}

/**
 * Create a signed CAPTCHA verification cookie.
 *
 * Cookie format:
 * v1.<expiry>.<random_nonce>.<signature>
 */
export function createTurnstileGateCookie(
  requestTime = Date.now()
): string {
  if (!Number.isSafeInteger(requestTime) || requestTime <= 0) {
    throw new Error('Invalid Turnstile gate creation time.')
  }

  const issuedAt = Math.floor(requestTime / 1000)

  const expires =
    issuedAt + TURNSTILE_GATE_TTL_SECONDS

  // Cryptographically secure random nonce.
  const nonce = randomBytes(16).toString('base64url')

  const payload = `v1.${expires}.${nonce}`

  const signature = signPayload(payload)

  return `${payload}.${signature}`
}

/**
 * Verify a signed CAPTCHA verification cookie.
 *
 * Returns false if:
 * - Cookie is missing or malformed.
 * - Cookie signature is invalid.
 * - Cookie has expired.
 * - Cookie has an invalid expiry.
 * - Cookie expiry exceeds the configured TTL.
 * - Signing secret is unavailable.
 */
export function verifyTurnstileGateCookie(
  cookieValue: string | null | undefined,
  now = Date.now()
): boolean {
  try {
    if (
      !cookieValue ||
      typeof cookieValue !== 'string' ||
      cookieValue.length > 512
    ) {
      return false
    }

    if (!Number.isSafeInteger(now) || now <= 0) {
      return false
    }

    const parts = cookieValue.split('.')

    if (parts.length !== 4) {
      return false
    }

    const [version, expiryString, nonce, signatureString] = parts

    if (version !== 'v1') {
      return false
    }

    // Validate the expiry format.
    if (!/^\d{1,12}$/.test(expiryString)) {
      return false
    }

    // A 16-byte base64url nonce has 22 characters.
    if (!/^[A-Za-z0-9_-]{22}$/.test(nonce)) {
      return false
    }

    // SHA-256 base64url signature has 43 characters.
    if (!/^[A-Za-z0-9_-]{43}$/.test(signatureString)) {
      return false
    }

    const expires = Number(expiryString)
    const nowSeconds = Math.floor(now / 1000)

    if (!Number.isSafeInteger(expires)) {
      return false
    }

    // Reject expired cookies.
    if (expires <= nowSeconds) {
      return false
    }

    // Reject cookies with an unexpectedly long lifetime.
    if (
      expires >
      nowSeconds + TURNSTILE_GATE_TTL_SECONDS + CLOCK_SKEW_SECONDS
    ) {
      return false
    }

    const payload = `${version}.${expiryString}.${nonce}`

    const expectedSignature = signPayload(payload)

    const actualBuffer = Buffer.from(
      signatureString,
      'base64url'
    )

    const expectedBuffer = Buffer.from(
      expectedSignature,
      'base64url'
    )

    // Check equal lengths before timing-safe comparison.
    if (actualBuffer.length !== expectedBuffer.length) {
      return false
    }

    // Constant-time signature comparison.
    return timingSafeEqual(actualBuffer, expectedBuffer)
  } catch {
    return false
  }
}
