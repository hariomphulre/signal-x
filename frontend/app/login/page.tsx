
'use client'

import { useAuth } from '@/context/AuthContext'
import { parseApiResponse } from '@/lib/parseApiResponse'
import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { useRouter } from 'next/navigation'
import React, { useState } from 'react'
import { RiFingerprintFill } from 'react-icons/ri'
import { GoPasskeyFill } from 'react-icons/go'
import { MdKey } from 'react-icons/md'

type AuthSuccessPayload = {
  sessionId: string
  userId: string
  username: string
  roles?: string[]
  location?: string
  loginAt?: string
  isGuest?: boolean
}

type AuthApiResult = {
  error?: string
  sessionId?: string
  userId?: string
  username?: string
  roles?: string[]
  location?: string
  loginAt?: string
}

function asAuthSuccess(
  result: AuthApiResult,
  isGuest = false
): AuthSuccessPayload | null {
  if (!result.sessionId || !result.userId || !result.username) {
    return null
  }

  return {
    sessionId: result.sessionId,
    userId: result.userId,
    username: result.username,
    roles: result.roles,
    location: result.location,
    loginAt: result.loginAt,
    isGuest,
  }
}

/* Decorative dummy QR code */
function createDummyQR(): boolean[][] {
  const size = 29

  const matrix = Array.from(
    { length: size },
    () => Array<boolean>(size).fill(false)
  )

  const reserved = Array.from(
    { length: size },
    () => Array<boolean>(size).fill(false)
  )

  const addFinder = (ox: number, oy: number) => {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const px = ox + x
        const py = oy + y

        if (
          px < 0 ||
          px >= size ||
          py < 0 ||
          py >= size
        ) {
          continue
        }

        reserved[py][px] = true

        if (x >= 0 && x <= 6 && y >= 0 && y <= 6) {
          matrix[py][px] =
            x === 0 ||
            x === 6 ||
            y === 0 ||
            y === 6 ||
            (x >= 2 && x <= 4 && y >= 2 && y <= 4)
        }
      }
    }
  }

  addFinder(0, 0)
  addFinder(22, 0)
  addFinder(0, 22)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (reserved[y][x]) continue

      matrix[y][x] =
        ((x * x * 3 + y * y * 5 + x * y * 7 + x * 13 + y * 17) % 11) < 5
    }
  }

  return matrix
}

const QR_MATRIX = createDummyQR()

function DummyQRCode() {
  return (
    <div className="relative mx-auto h-[212px] w-[212px] rounded-[5px] bg-white p-[10px] shadow-sm">
      <svg
        viewBox="0 0 29 29"
        className="h-full w-full"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Decorative Signal-X QR placeholder"
        role="img"
      >
        <rect width="29" height="29" fill="white" />

        {QR_MATRIX.flatMap((row, y) =>
          row.map((filled, x) =>
            filled ? (
              <rect
                key={`${x}-${y}`}
                x={x}
                y={y}
                width="1"
                height="1"
                fill="#090B10"
              />
            ) : null
          )
        )}
      </svg>

      <div className="absolute left-1/2 top-1/2 flex h-[43px] w-[43px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-lg border-[4px] border-white bg-[#22252B] shadow-md">
        <span className="text-[12px] font-black tracking-tight text-white">
          SX
        </span>
      </div>
    </div>
  )
}

export default function LoginPage() {
  const router = useRouter()
  const { setSession } = useAuth()

  const [username, setUsername] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [guestLoading, setGuestLoading] = useState(false)

  const isBusy = loading || guestLoading

  const persistAndGo = (payload: AuthSuccessPayload) => {
    setSession({
      sessionId: payload.sessionId,
      userId: payload.userId,
      username: payload.username,
      roles: Array.isArray(payload.roles) ? payload.roles : [],
      location: payload.location || 'India',
      loginAt: payload.loginAt || new Date().toISOString(),
      isGuest: Boolean(payload.isGuest),
    })

    router.replace('/sessions')
  }

  // Fingerprint / Passkey Login
  const handleFingerprintLogin = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault()
    setError('')

    if (!username.trim()) {
      setError('Username is required.')
      return
    }

    if (
      typeof window !== 'undefined' &&
      !window.isSecureContext
    ) {
      setError('Passkey authentication requires HTTPS.')
      return
    }

    setLoading(true)

    try {
      const challengeRes = await fetch(
        '/api/auth/login-challenge',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            username: username.trim(),
          }),
        }
      )

      const challengeResult = await parseApiResponse<{
        error?: string
        options?: PublicKeyCredentialRequestOptionsJSON
        userId?: string
      }>(challengeRes)

      if (!challengeRes.ok) {
        setError(
          challengeResult.error ||
            'Failed to start authentication.'
        )
        return
      }

      if (!challengeResult.options || !challengeResult.userId) {
        setError('Invalid authentication response.')
        return
      }

      const authResult = await startAuthentication({
        optionsJSON: challengeResult.options,
      })

      const verifyRes = await fetch(
        '/api/auth/login-verify',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            userId: challengeResult.userId,
            cred: authResult,
          }),
        }
      )

      const verifyResult =
        await parseApiResponse<AuthApiResult>(verifyRes)

      if (!verifyRes.ok) {
        setError(
          verifyResult.error || 'Authentication failed.'
        )
        return
      }

      const session = asAuthSuccess(verifyResult)

      if (!session) {
        setError('Invalid authentication session.')
        return
      }

      persistAndGo(session)
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        err.name === 'NotAllowedError'
      ) {
        setError('Authentication was cancelled or timed out.')
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Login failed.'
        )
      }
    } finally {
      setLoading(false)
    }
  }

  // Guest Login
  const handleGuestLogin = async () => {
    if (isBusy) return

    setError('')
    setGuestLoading(true)

    try {
      const res = await fetch('/api/auth/guest-login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      })

      const result =
        await parseApiResponse<AuthApiResult>(res)

      if (!res.ok) {
        setError(result.error || 'Guest login failed.')
        return
      }

      const session = asAuthSuccess(result, true)

      if (!session) {
        setError('Invalid guest session.')
        return
      }

      persistAndGo(session)
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Guest login failed.'
      )
    } finally {
      setGuestLoading(false)
    }
  }

  return (
    <main className="relative flex min-h-screen w-full flex-col bg-[#101114] font-sans text-[#f5f5f5]">

      {/* Top-left Website Name */}
      <header className="absolute left-0 top-0 z-20 flex h-[65px] w-full items-center px-8">
        <span className="text-[21px] font-semibold tracking-[-0.5px] text-[#E8EAED]">
          Signal-X
        </span>
      </header>

      {/* Centered Login Area */}
      <div className="flex flex-1 items-center justify-center px-5 pb-8 pt-[75px]">

        {/* Login Card */}
        <div className="w-full max-w-[850px] overflow-hidden rounded-[6px] border border-[#292B30] bg-[#303030] shadow-[0_12px_40px_rgba(0,0,0,0.45)]">

          <div className="grid grid-cols-1 min-[850px]:grid-cols-[1.8fr_1fr]">

            {/* LEFT: Login Form */}
            <div className="flex flex-col justify-center px-8 py-7 sm:px-10">

              <div className="mb-6 text-center">
                <h1 className="text-[30px] font-bold leading-tight tracking-tight text-[#F5F5F5]">
                  Welcome back!
                </h1>

                <p className="mt-2 text-[16px] text-[#B9BBC2]">
                  Authenticate to access the centralized traffic control, surveillance &amp; emergency response system.
                </p>
              </div>

              <form
                onSubmit={handleFingerprintLogin}
                className="space-y-1"
              >

                {/* Username */}
                <div>
                  <label
                    htmlFor="login-username"
                    className="mb-2 block text-[14px] font-bold text-[#B9BBC2]"
                  >
                    IAM USERNAME
                  </label>

                  <div className="relative">
                    <GoPasskeyFill className="absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[#8F98A8]" />

                    <input
                      id="login-username"
                      name="username"
                      type="text"
                      placeholder='Enter username'
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      disabled={isBusy}
                      className="h-[49px] w-full rounded-[8px] border border-[#17191D] bg-[#191B20] px-3 pl-11 text-[15px] text-white outline-none transition focus:border-[#669DF6] focus:ring-1 focus:ring-[#669DF6] disabled:opacity-50"
                    />
                  </div>
                </div>

                {/* Username Help Links */}
                <div className="flex flex-wrap mb-5 pr-1 items-center justify-end gap-x-4 text-[12px]">
                  <a
                    className="text-gray-300 transition-colors"
                  >
                    Forgot username? Login with QR code
                  </a>
                </div>

                {/* Error */}
                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="rounded bg-[#F28B82]/10 px-3 py-2 text-[13px] text-[#F28B82]"
                  >
                    {error}
                  </div>
                )}

                {/* Login with Fingerprint */}
                <button
                  type="submit"
                  disabled={isBusy}
                  className="group flex w-full items-center justify-center gap-2 rounded-[8px] border border-[#30343B] bg-[#17191D] px-4 py-3 font-medium text-[#669DF6] transition-colors hover:text-[#AECBFA] focus:outline-none focus:ring-2 focus:ring-[#669DF6] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RiFingerprintFill
                    className={`h-5 w-5 text-[#669DF6] transition-colors group-hover:text-[#AECBFA] ${
                      loading ? 'animate-pulse' : ''
                    }`}
                  />

                  {loading
                    ? 'Authenticating...'
                    : 'Login with Fingerprint'}
                </button>

                {/* Troubleshooting and Access Request */}
                <div className="text-right mb-5 text-[12px]">
                  <a
                    href="mailto:support@hariomphulre.tech?subject=Signal-X%20Access%20Request"
                    className="text-gray-300 transition-colors pr-1 hover:underline"
                  >
                    Troubleshoot? Send access request to admin
                  </a>
                </div>

                {/* OR Divider */}
                <div className="flex items-center mb-5 gap-3">
                  <div className="h-px flex-1 bg-[#50545D]" />

                  <span className="text-[12px] font-medium uppercase tracking-wider text-[#9AA0A6]">
                    OR
                  </span>

                  <div className="h-px flex-1 bg-[#50545D]" />
                </div>

                {/* Guest Login */}
                <button
                  type="button"
                  onClick={handleGuestLogin}
                  disabled={isBusy}
                  className="group flex w-full items-center justify-center gap-2 rounded-[8px] border border-[#30343B] bg-[#17191D] px-4 py-3 font-medium text-[#669DF6] transition-colors hover:text-[#AECBFA] focus:outline-none focus:ring-2 focus:ring-[#669DF6] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <MdKey className="h-5 w-5 text-[#669DF6] transition-colors group-hover:text-[#AECBFA]" />

                  {guestLoading
                    ? 'Signing in...'
                    : 'Guest Login'}
                </button>

              </form>
            </div>

            {/* RIGHT: QR Code */}
            <div
              id="qr-login"
              className="flex flex-col items-center justify-center border-t border-[#45474D] px-7 py-9 text-center min-[850px]:border-l min-[850px]:border-t-0"
            >
              <DummyQRCode />

              <h2 className="mt-9 text-[28px] font-bold leading-tight tracking-tight text-[#F5F5F5]">
                Log in with QR
                <br />
                Code
              </h2>

              <p className="mt-3 max-w-[265px] text-[16px] leading-[24px] text-[#B9BBC2]">
                Scan this with mobile to direct fingerprint login.
              </p>

            </div>
          </div>
        </div>
      </div>

      {/* Centered Bottom Links */}
      <nav
        aria-label="Footer navigation"
        className="mb-7 flex w-full flex-wrap items-center justify-center gap-x-5 gap-y-3 px-5 text-[11px] font-medium text-[#858B96]"
      >
        <a href="/terms" className="transition hover:text-white">
          Terms
        </a>

        <a href="/privacy" className="transition hover:text-white">
          Privacy
        </a>

        <a href="/docs" className="transition hover:text-white">
          Docs
        </a>

        <a
          href="mailto:support@hariomphulre.tech"
          className="transition hover:text-white"
        >
          Contact
        </a>

        <a
          href="https://github.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="transition hover:text-white"
        >
          Signal-X Support
        </a>

        <button
          type="button"
          className="transition hover:text-white"
        >
          Manage cookies
        </button>
      </nav>

    </main>
  )
}
