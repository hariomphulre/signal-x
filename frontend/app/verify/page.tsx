'use client'

import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState } from 'react'

function VerificationContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const turnstileRef = useRef<TurnstileInstance | null>(null)
  const verificationLockedRef = useRef(false)
  const processedTokenRef = useRef<string | null>(null)
  const successRef = useRef(false)
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [siteKey, setSiteKey] = useState('')
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [widgetLoaded, setWidgetLoaded] = useState(false)
  const [rayId, setRayId] = useState<string | null>(null)
  const [configurationUnavailable, setConfigurationUnavailable] = useState(false)

  // Load the Turnstile site key and check verification status.
  useEffect(() => {
    let mounted = true

    const loadSiteKey = async () => {
      try {
        const response = await fetch('/api/turnstile/site-key', {
          cache: 'no-store',
        })

        if (!response.ok) {
          throw new Error('Failed to load site key')
        }

        const data = (await response.json()) as {
          siteKey?: string
          rayId?: string
          configured?: boolean
        }

        if (data.configured === false) {
          throw new Error('TURNSTILE_SECRET_KEY is unavailable in the production frontend container')
        }

        if (!data.siteKey) {
          throw new Error('Site key unavailable')
        }

        if (mounted) {
          setSiteKey(data.siteKey)
        }

        const cfRay =
          response.headers.get('x-ray-id')?.trim() ||
          data.rayId ||
          null

        if (mounted && cfRay) {
          setRayId(cfRay)
        }
      } catch (loadError) {
        if (mounted) {
          setConfigurationUnavailable(true)
          setError(
            loadError instanceof Error && loadError.message.includes('TURNSTILE_SECRET_KEY')
              ? 'Security verification is unavailable because the server Turnstile secret is missing.'
              : 'Security verification is unavailable.'
          )
        }
      }
    }

    void loadSiteKey()

    return () => {
      mounted = false
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current)
        redirectTimerRef.current = null
      }
    }
  }, [router])

  // Verify the Turnstile token using the backend.
  const verifyToken = async (token: string) => {
    // Turnstile may invoke onSuccess more than once. These refs guard the
    // request synchronously, before React has time to render a state update.
    if (
      successRef.current ||
      verificationLockedRef.current ||
      !token ||
      processedTokenRef.current === token
    ) {
      return
    }

    verificationLockedRef.current = true
    processedTokenRef.current = token
    setVerifying(true)
    setError('')

    try {
      const response = await fetch('/api/turnstile/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ token }),
        cache: 'no-store',
      })

      const result = (await response.json().catch(() => ({}))) as {
        error?: string
        rayId?: string
      }

      const responseRayId =
        response.headers.get('x-ray-id')?.trim() ||
        result.rayId ||
        null

      if (responseRayId) {
        setRayId(responseRayId)
      }

      if (!response.ok) {
        setError(result.error || 'Verification failed. Please try again.')
        setVerifying(false)

        if (response.status === 503) {
          setConfigurationUnavailable(true)
          verificationLockedRef.current = true
          processedTokenRef.current = token
        } else {
          verificationLockedRef.current = false
          processedTokenRef.current = null
          turnstileRef.current?.reset()
        }
        return
      }

      setVerifying(false)
      successRef.current = true

      // Keep the Cloudflare success state visible briefly, but never show
      // the verification spinner again after the server response succeeds.
      redirectTimerRef.current = setTimeout(() => {
        window.location.replace('/login')
      }, 500)
    } catch {
      setError('A network error occurred. Please try again.')
      setVerifying(false)
      verificationLockedRef.current = false
      processedTokenRef.current = null
      turnstileRef.current?.reset()
    }
  }

  return (
    <main
      className="relative min-h-screen min-h-[100svh] w-full overflow-hidden bg-black text-[#f5f5f5]"
      style={{
        fontFamily: 'Arial, Helvetica, sans-serif',
      }}
    >
      {/* Main Content */}
      <div className="mx-auto min-h-screen w-full max-w-[962px] px-0 pt-[18vh] max-[1010px]:px-6">

        {/* Website Logo and Domain */}
        <div className="flex items-center gap-[24px]">

          {/* Signal-X Style Logo */}
        

          <h1 className="whitespace-nowrap text-[42px] font-bold leading-[1.15] tracking-[-0.8px] text-[#f5f5f5] max-[640px]:text-[27px]">
            signal-x.hariomphulre.tech
          </h1>
        </div>

        {/* Verification Heading */}
        <h2 className="mt-[10px] text-[26px] font-semibold leading-[32px] tracking-[-0.3px] text-[#f5f5f5] max-[640px]:text-[22px]">
          Performing security verification
        </h2>

        {/* Description */}
        <p className="mt-[10px] max-w-full text-[16px] font-normal leading-[26px] text-[#a6a6a6]">
          This website uses a security service to protect against malicious bots. This page is displayed while the website
          <br className="hidden sm:block" />
          {' '}verifies you are not a bot.
        </p>

        <div className="mt-[22px] max-w-[340px]">
          {!siteKey && !error && (
            <p className="mt-2 text-[13px] leading-5 text-[#a6a6a6]">
              Loading captcha challenge...
            </p>
          )}

          {/* Turnstile Widget */}
          {siteKey && !configurationUnavailable && (
            <div className={verifying ? 'pointer-events-none opacity-70' : ''}>
              <Turnstile
                ref={turnstileRef}
                siteKey={siteKey}
                onWidgetLoad={() => {
                  setWidgetLoaded(true)
                  setError('')
                }}
                onSuccess={verifyToken}
                onExpire={() => {
                  if (successRef.current) return
                  verificationLockedRef.current = false
                  processedTokenRef.current = null
                  setVerifying(false)
                  setError('The verification expired. Please retry.')
                  turnstileRef.current?.reset()
                }}
                onError={(errorCode) => {
                  if (successRef.current) return
                  verificationLockedRef.current = false
                  processedTokenRef.current = null
                  setVerifying(false)
                  setError(
                    errorCode === '300010'
                      ? 'The CAPTCHA site key is not allowed for this domain. Please contact the administrator.'
                      : `The security challenge could not be completed${errorCode ? ` (${errorCode})` : ''}.`
                  )
                  turnstileRef.current?.reset()
                }}
                onTimeout={() => {
                  if (successRef.current) return
                  verificationLockedRef.current = false
                  processedTokenRef.current = null
                  setVerifying(false)
                  setError('The security check timed out. Please retry.')
                  turnstileRef.current?.reset()
                }}
                options={{
                  theme: 'dark',
                  size: 'normal',
                  execution: 'render',
                  appearance: 'always',
                  retry: 'auto',
                }}
              />
            </div>
          )}

          {/* Error Message */}
          {error && (
            <p
              role="alert"
              className="mt-[12px] text-[13px] leading-5 text-[#f28b82]"
            >
              {error}
            </p>
          )}
        </div>
      </div>

      {/* Bottom Cloudflare Footer */}
      <footer
        className="absolute bottom-[20px] left-1/2 w-[calc(100%-48px)] max-w-[962px] -translate-x-1/2 border-t border-[#b0b0b0] pt-[18px] text-center max-[640px]:relative max-[640px]:bottom-auto max-[640px]:mt-28 max-[640px]:pb-6"
      >
        {/* Ray ID */}
        <p className="text-[12px] font-normal leading-[18px] text-[#e5e5e5]">
          Ray ID: {rayId ?? '—'}
        </p>

        {/* Cloudflare Footer Links */}
        <div className="mt-[2px] flex items-center justify-center gap-[7px] text-[12px] leading-[18px] text-[#e5e5e5]">

          <span>
            Performance and Security by{' '}
            <a
              href="https://www.cloudflare.com/products/turnstile/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#8ab4f8] underline decoration-[#8ab4f8]/60 hover:text-[#aecbfa]"
            >
              Cloudflare
            </a>
          </span>

          <span aria-hidden="true">|</span>

          <a
            href="https://www.cloudflare.com/privacypolicy/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#8ab4f8] underline decoration-[#8ab4f8]/60 hover:text-[#aecbfa]"
          >
            Privacy
          </a>
        </div>
      </footer>
    </main>
  )
}

export default function VerificationPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-black" />
      }
    >
      <VerificationContent />
    </Suspense>
  )
}
