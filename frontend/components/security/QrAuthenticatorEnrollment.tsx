
'use client'

import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'

type EnrollmentStatus =
  | 'idle'
  | 'starting'
  | 'pending'
  | 'completed'
  | 'expired'
  | 'cancelled'
  | 'error'
  | 'failed'

type StartResponse = {
  success?: boolean
  qrUrl?: string
  pairingCode?: string
  expiresAt?: string
  error?: string
}

type StatusResponse = {
  success?: boolean
  status?: string
  completed?: boolean
  error?: string
}

export interface QrAuthenticatorEnrollmentProps {
  /** Existing Signal-X sessionId. The API validates it against user_sessions. */
  sessionId: string
}

export default function QrAuthenticatorEnrollment({
  sessionId,
}: QrAuthenticatorEnrollmentProps) {
  const [status, setStatus] = useState<EnrollmentStatus>('idle')
  const [qrUrl, setQrUrl] = useState('')
  const [pairingCode, setPairingCode] = useState('')
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [error, setError] = useState('')

  const pollingRef = useRef(false)

  // Send the existing Signal-X session ID using the authentication
  // headers used by the rest of the application.
  const getSessionHeaders = useCallback(
    () => ({
      'X-Session-Id': sessionId,
      Authorization: `Bearer ${sessionId}`,
    }),
    [sessionId]
  )

  const startEnrollment = async () => {
    if (!sessionId || status === 'starting') return

    setStatus('starting')
    setError('')
    setQrUrl('')
    setPairingCode('')
    setExpiresAt(null)
    setSecondsLeft(0)

    try {
      const response = await fetch('/api/auth/qr-enrollment/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionHeaders(),
        },
        body: JSON.stringify({
          label: 'Signal-X Mobile',
        }),
        cache: 'no-store',
      })

      const result = (await response.json().catch(() => ({}))) as StartResponse

      if (
        !response.ok ||
        !result.qrUrl ||
        !result.pairingCode ||
        !result.expiresAt
      ) {
        throw new Error(result.error || 'Unable to start QR enrollment.')
      }

      const expirationTime = new Date(result.expiresAt).getTime()

      if (!Number.isFinite(expirationTime) || expirationTime <= Date.now()) {
        throw new Error('The enrollment QR code has an invalid or expired expiry time.')
      }

      setQrUrl(result.qrUrl)
      setPairingCode(result.pairingCode)
      setExpiresAt(expirationTime)
      setStatus('pending')
    } catch (err) {
      setStatus('error')
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to start QR enrollment.'
      )
    }
  }

  const cancelEnrollment = useCallback(async () => {
    try {
      await fetch('/api/auth/qr-enrollment/cancel', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getSessionHeaders(),
        cache: 'no-store',
      })
    } catch {
      setError('Unable to confirm cancellation with the server.')
    } finally {
      setStatus('cancelled')
      setQrUrl('')
      setPairingCode('')
      setExpiresAt(null)
      setSecondsLeft(0)
    }
  }, [getSessionHeaders])

  // Poll the backend until enrollment completes or reaches a terminal state.
  useEffect(() => {
    if (status !== 'pending' || !sessionId) return

    let stopped = false

    const poll = async () => {
      if (pollingRef.current || stopped) return

      pollingRef.current = true

      try {
        const response = await fetch('/api/auth/qr-enrollment/status', {
          method: 'GET',
          credentials: 'same-origin',
          headers: getSessionHeaders(),
          cache: 'no-store',
        })

        const result = (await response.json().catch(() => ({}))) as StatusResponse

        if (stopped) return

        if (!response.ok) return

        if (result.status === 'completed') {
          setStatus('completed')
          setQrUrl('')
          setPairingCode('')
          setExpiresAt(null)
          setSecondsLeft(0)
          return
        }

        if (result.status === 'expired') {
          setStatus('expired')
          setQrUrl('')
          setPairingCode('')
          setExpiresAt(null)
          setSecondsLeft(0)
          return
        }

        if (result.status === 'cancelled') {
          setStatus('cancelled')
          setQrUrl('')
          setPairingCode('')
          setExpiresAt(null)
          setSecondsLeft(0)
          return
        }

        if (result.status === 'failed') {
          setStatus('failed')
          setError(result.error || 'QR authenticator enrollment failed.')
          setQrUrl('')
          setPairingCode('')
          setExpiresAt(null)
          setSecondsLeft(0)
        }
      } catch {
        // Retry transient network errors on the next polling interval.
      } finally {
        pollingRef.current = false
      }
    }

    void poll()

    const timer = window.setInterval(() => {
      void poll()
    }, 2000)

    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [status, sessionId, getSessionHeaders])

  // Countdown for the enrollment QR code.
  useEffect(() => {
    if (!expiresAt || status !== 'pending') return

    const update = () => {
      const remaining = Math.max(
        0,
        Math.ceil((expiresAt - Date.now()) / 1000)
      )

      setSecondsLeft(remaining)

      if (remaining === 0) {
        setStatus('expired')
        setQrUrl('')
        setPairingCode('')
      }
    }

    update()

    const timer = window.setInterval(update, 1000)

    return () => window.clearInterval(timer)
  }, [expiresAt, status])

  const canStart =
    status === 'idle' ||
    status === 'error' ||
    status === 'cancelled' ||
    status === 'expired' ||
    status === 'failed'

  return (
    <section className="rounded-xl border border-[#30343B] bg-[#191B20] p-5 text-[#E8EAED]">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">
            QR Login Authenticator
          </h2>

          <p className="mt-1 text-sm text-[#A6A6A6]">
            Register a mobile passkey to securely access this account through QR login.
          </p>
        </div>

        <span className="rounded-md border border-[#3B4655] px-2 py-1 text-xs text-[#AECBFA]">
          WebAuthn
        </span>
      </div>

      {/* Start or restart enrollment */}
      {canStart && (
        <div className="mt-5">
          {error && (
            <p role="alert" className="mb-3 text-sm text-[#F28B82]">
              {error}
            </p>
          )}

          {status === 'expired' && (
            <p className="mb-3 text-sm text-[#F9AB00]">
              This enrollment QR code expired. Start a new enrollment.
            </p>
          )}

          {status === 'cancelled' && (
            <p className="mb-3 text-sm text-[#A6A6A6]">
              Enrollment cancelled.
            </p>
          )}

          {status === 'failed' && (
            <p className="mb-3 text-sm text-[#F28B82]">
              Enrollment failed. You can try again.
            </p>
          )}

          <button
            type="button"
            onClick={startEnrollment}
            disabled={!sessionId}
            className="rounded-lg bg-[#263850] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#314968] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Register mobile QR passkey
          </button>
        </div>
      )}

      {/* Enrollment starting */}
      {status === 'starting' && (
        <p className="mt-5 text-sm text-[#A6A6A6]">
          Creating a secure enrollment request…
        </p>
      )}

      {/* QR code and pairing instructions */}
      {status === 'pending' && qrUrl && (
        <div className="mt-5 grid gap-5 sm:grid-cols-[220px_1fr] sm:items-center">
          <div className="mx-auto rounded-lg bg-white p-3">
            <QRCodeSVG
              value={qrUrl}
              size={190}
              level="M"
              marginSize={2}
            />
          </div>

          <div>
            <p className="text-sm font-medium">
              1. Scan this QR code using the mobile device you want to register.
            </p>

            <p className="mt-2 text-sm text-[#A6A6A6]">
              2. Confirm that the pairing code shown on both screens matches.
            </p>

            <div className="mt-4 rounded-lg border border-[#3B4655] bg-[#101820] p-2">
              <p className="text-xs uppercase tracking-wider text-[#9AA0A6]">
                Pairing code
              </p>

              <p className="mt-1 font-mono text-3xl font-bold tracking-[0.25em] text-[#AECBFA]">
                {pairingCode}
              </p>
            </div>

            <p className="mt-3 text-xs text-[#A6A6A6]">
              Expires in {secondsLeft}s. Keep this page open until registration finishes.
            </p>

            <button
              type="button"
              onClick={cancelEnrollment}
              className="mt-4 text-sm text-[#F28B82] underline underline-offset-4"
            >
              Cancel enrollment
            </button>
          </div>
        </div>
      )}

      {/* Enrollment completed */}
      {status === 'completed' && (
        <div className="mt-5 rounded-lg border border-[#245C3A] bg-[#10271B] p-4">
          <p className="font-semibold text-[#81C995]">
            QR Login authenticator registered successfully.
          </p>

          <p className="mt-1 text-sm text-[#B9C8BC]">
            This Signal-X account is now linked to the enrolled mobile authenticator.
          </p>
        </div>
      )}
    </section>
  )
}
