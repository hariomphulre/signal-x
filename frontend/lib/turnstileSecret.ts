const TURNSTILE_SECRET_ENV_CANDIDATES = [
  'TURNSTILE_SECRET_KEY',
  'CLOUDFLARE_TURNSTILE_SECRET_KEY',
  'TURNSTILE_SECRET',
  'CLOUDFLARE_TURNSTILE_SECRET',
  'CF_TURNSTILE_SECRET_KEY',
  // Last-resort compatibility fallback for misconfigured environments.
  'NEXT_PUBLIC_TURNSTILE_SECRET_KEY',
] as const

export type TurnstileSecretResolution = {
  secret: string | null
  source: string | null
}

export function resolveTurnstileSecret(): TurnstileSecretResolution {
  for (const key of TURNSTILE_SECRET_ENV_CANDIDATES) {
    const value = process.env[key]?.trim()
    if (value) {
      return {
        secret: value,
        source: key,
      }
    }
  }

  return {
    secret: null,
    source: null,
  }
}

export function getTurnstileSecretEnvPresence() {
  return TURNSTILE_SECRET_ENV_CANDIDATES.reduce<Record<string, boolean>>((acc, key) => {
    acc[key] = Boolean(process.env[key]?.trim())
    return acc
  }, {})
}
