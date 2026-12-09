'use client'

import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'

type EnrollmentStatus = 'idle' | 'starting' | 'pending' | 'completed' | 'expired' | 'cancelled' | 'error'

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

  const startEnrollment = async () => {
    if (!sessionId || status === 'starting') return

    setStatus('starting')
    setError('')
    setQrUrl('')
    setPairingCode('')

    try {
      const response = await fetch('/api/auth/qr-enrollment/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionId}`,
        },
        body: JSON.stringify({ label: 'Signal-X Mobile' }),
        cache: 'no-store',
      })

      const result = await response.json().catch(() => ({})) as StartResponse
      if (!response.ok || !result.qrUrl || !result.pairingCode || !result.expiresAt) {
        throw new Error(result.error || 'Unable to start QR enrollment.')
      }

      setQrUrl(result.qrUrl)
      setPairingCode(result.pairingCode)
      setExpiresAt(new Date(result.expiresAt).getTime())
      setStatus('pending')
    } catch (err) {
      setStatus('error')
      setError(err instanceof Error ? err.message : 'Unable to start QR enrollment.')
    }
  }

  const cancelEnrollment = useCallback(async () => {
    try {
      await fetch('/api/auth/qr-enrollment/cancel', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      })
    } finally {
      setStatus('cancelled')
      setQrUrl('')
      setPairingCode('')
      setExpiresAt(null)
    }
  }, [])

  useEffect(() => {
    if (status !== 'pending') return

    let stopped = false
    const poll = async () => {
      if (pollingRef.current || stopped) return
      pollingRef.current = true
      try {
        const response = await fetch('/api/auth/qr-enrollment/status', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        })
        const result = await response.json().catch(() => ({})) as StatusResponse
        if (stopped) return

        if (response.ok && result.status === 'completed') {
          setStatus('completed')
          setQrUrl('')
          setPairingCode('')
          return
        }
        if (result.status === 'expired') {
          setStatus('expired')
          setQrUrl('')
          setPairingCode('')
          return
        }
        if (result.status === 'cancelled' || result.status === 'failed') {
          setStatus(result.status)
          setQrUrl('')
          setPairingCode('')
        }
      } catch {
        // A transient polling failure is retried on the next interval.
      } finally {
        pollingRef.current = false
      }
    }

    void poll()
    const timer = window.setInterval(() => void poll(), 2000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [status])

  useEffect(() => {
    if (!expiresAt || status !== 'pending') return
    const update = () => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (remaining === 0) setStatus('expired')
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt, status])

  return (
    <section className="rounded-xl border border-[#30343B] bg-[#191B20] p-5 text-[#E8EAED]">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">QR Login Authenticator</h2>
          <p className="mt-1 text-sm text-[#A6A6A6]">
            Register a mobile passkey to securely access this account through QR login.
          </p>
        </div>
        <span className="rounded-md border border-[#3B4655] px-2 py-1 text-xs text-[#AECBFA]">
          WebAuthn
        </span>
      </div>

      {status === 'idle' || status === 'error' || status === 'cancelled' || status === 'expired' ? (
        <div className="mt-5">
          {error && <p role="alert" className="mb-3 text-sm text-[#F28B82]">{error}</p>}
          {status === 'expired' && (
            <p className="mb-3 text-sm text-[#F9AB00]">This enrollment QR code expired. Start a new enrollment.</p>
          )}
          {status === 'cancelled' && (
            <p className="mb-3 text-sm text-[#A6A6A6]">Enrollment cancelled.</p>
          )}
          <button
            type="button"
            onClick={startEnrollment}
            disabled={!sessionId || status === 'starting'}
            className="rounded-lg bg-[#263850] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#314968] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {status === 'starting' ? 'Creating secure enrollment…' : 'Register mobile QR passkey'}
          </button>
        </div>
      ) : null}

      {status === 'starting' && (
        <p className="mt-5 text-sm text-[#A6A6A6]">Creating a secure enrollment request…</p>
      )}

      {status === 'pending' && qrUrl && (
        <div className="mt-5 grid gap-5 sm:grid-cols-[220px_1fr] sm:items-center">
          <div className="mx-auto rounded-lg bg-white p-3">
            <QRCodeSVG value={qrUrl} size={190} level="M" marginSize={2} />
          </div>
          <div>
            <p className="text-sm font-medium">1. Scan this QR code using the mobile device you want to register.</p>
            <p className="mt-2 text-sm text-[#A6A6A6]">2. Confirm that the pairing code shown on both screens matches.</p>
            <div className="mt-4 rounded-lg border border-[#3B4655] bg-[#101820] p-3">
              <p className="text-xs uppercase tracking-wider text-[#9AA0A6]">Pairing code</p>
              <p className="mt-1 font-mono text-3xl font-bold tracking-[0.25em] text-[#AECBFA]">{pairingCode}</p>
            </div>
            <p className="mt-3 text-xs text-[#A6A6A6]">Expires in {secondsLeft}s. Keep this page open until registration finishes.</p>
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

      {status === 'completed' && (
        <div className="mt-5 rounded-lg border border-[#245C3A] bg-[#10271B] p-4">
          <p className="font-semibold text-[#81C995]">QR Login authenticator registered successfully.</p>
          <p className="mt-1 text-sm text-[#B9C8BC]">This Signal-X account is now linked to the enrolled mobile authenticator.</p>
        </div>
      )}
    </section>
  )
}
