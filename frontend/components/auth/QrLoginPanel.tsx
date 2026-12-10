'use client'

import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'

type QrLoginStatus =
  | 'starting'
  | 'pending'
  | 'selecting'
  | 'completing'
  | 'completed'
  | 'expired'
  | 'cancelled'
  | 'error'

type QrLoginAccount = {
  userId: string
  username: string
  role: string
  locationScope: string
  locationPath: string
}

export type QrLoginAuthPayload = {
  sessionId: string
  userId: string
  username: string
  roles?: string[]
  location?: string
  loginAt?: string
  isGuest?: boolean
}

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
  expiresAt?: string
  error?: string
}

export interface QrLoginPanelProps {
  onAuthenticated: (payload: QrLoginAuthPayload) => void
  disabled?: boolean
}

export default function QrLoginPanel({
  onAuthenticated,
  disabled = false,
}: QrLoginPanelProps) {
  const [status, setStatus] = useState<QrLoginStatus>('starting')
  const [qrUrl, setQrUrl] = useState('')
  const [pairingCode, setPairingCode] = useState('')
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [accounts, setAccounts] = useState<QrLoginAccount[]>([])
  const [error, setError] = useState('')

  const startingRef = useRef(false)
  const pollingRef = useRef(false)
  const autoStartedRef = useRef(false)

  const clearQr = useCallback(() => {
    setQrUrl('')
    setPairingCode('')
    setExpiresAt(null)
    setSecondsLeft(0)
  }, [])

  const startLogin = useCallback(async () => {
    if (startingRef.current || disabled) return
    startingRef.current = true
    setStatus('starting')
    setError('')
    setAccounts([])
    clearQr()

    try {
      const response = await fetch('/api/auth/qr-login/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        cache: 'no-store',
      })
      const result = (await response.json().catch(() => ({}))) as StartResponse

      if (!response.ok || !result.qrUrl || !result.pairingCode || !result.expiresAt) {
        throw new Error(result.error || 'Unable to generate QR Login code.')
      }

      const expiry = new Date(result.expiresAt).getTime()
      if (!Number.isFinite(expiry) || expiry <= Date.now()) {
        throw new Error('The server returned an expired QR Login code.')
      }

      setQrUrl(result.qrUrl)
      setPairingCode(result.pairingCode)
      setExpiresAt(expiry)
      setStatus('pending')
    } catch (err) {
      setStatus('error')
      setError(err instanceof Error ? err.message : 'Unable to generate QR Login code.')
    } finally {
      startingRef.current = false
    }
  }, [clearQr, disabled])

  // Generate the actual QR as soon as the login panel loads.
  useEffect(() => {
    if (disabled || autoStartedRef.current) return

    autoStartedRef.current = true
    void startLogin()
  }, [disabled, startLogin])

  const cancelLogin = useCallback(async () => {
    try {
      await fetch('/api/auth/qr-login/cancel', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      })
    } catch {
      // The transaction still expires server-side if cancellation cannot reach the API.
    }
    clearQr()
    setAccounts([])
    setStatus('cancelled')
  }, [clearQr])

  useEffect(() => {
    if (status !== 'pending') return

    let stopped = false

    const poll = async () => {
      if (pollingRef.current || stopped) return
      pollingRef.current = true

      try {
        const response = await fetch('/api/auth/qr-login/status', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        })
        const result = (await response.json().catch(() => ({}))) as StatusResponse
        if (stopped) return
        if (!response.ok) throw new Error(result.error || 'Unable to check QR Login status.')

        setError('')

      if (result.status === 'mobile_verified') {
          const accountsResponse = await fetch('/api/auth/qr-login/accounts', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          })
          const accountsResult = await accountsResponse.json().catch(() => ({})) as {
            accounts?: QrLoginAccount[]
            error?: string
          }
          if (stopped) return
          if (!accountsResponse.ok || !Array.isArray(accountsResult.accounts) || accountsResult.accounts.length === 0) {
            throw new Error(accountsResult.error || 'No Signal-X accounts are linked to this mobile authenticator.')
          }
          setAccounts(accountsResult.accounts)
          clearQr()
          setStatus('selecting')
          return
        }

        if (result.status === 'expired') {
          clearQr()
          setStatus('expired')
        } else if (result.status === 'cancelled') {
          clearQr()
          setStatus('cancelled')
        } else if (result.status === 'failed') {
          clearQr()
          setStatus('error')
          setError('Mobile verification failed. Generate a new QR code.')
        }
      } catch (err) {
        if (!stopped) {
          setError(err instanceof Error ? err.message : 'QR Login status check failed.')
        }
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
  }, [status, clearQr])

  useEffect(() => {
    if (!expiresAt || !['pending', 'selecting'].includes(status)) return

    const update = () => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (remaining === 0) {
        clearQr()
        setAccounts([])
        setStatus('expired')
      }
    }

    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt, status, clearQr])

  const selectAccount = async (userId: string) => {
    if (status !== 'selecting' || disabled) return
    setStatus('completing')
    setError('')

    try {
      const response = await fetch('/api/auth/qr-login/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
        cache: 'no-store',
      })
      const result = (await response.json().catch(() => ({}))) as QrLoginAuthPayload & { error?: string }

      if (!response.ok || !result.sessionId || !result.userId || !result.username) {
        throw new Error(result.error || 'Unable to complete QR Login.')
      }

      setStatus('completed')
      onAuthenticated(result)
    } catch (err) {
      setStatus('selecting')
      setError(err instanceof Error ? err.message : 'Unable to complete QR Login.')
    }
  }

  const canRestart = ['error', 'expired', 'cancelled'].includes(status)

  return (
    <div className="flex w-full flex-col items-center text-center">
      <p className="text-[11px] font-semibold tracking-[0.2em] text-[#A6A6A6]">SECURE ACCESS</p>
      <h2 className="mt-2 text-[25px] font-bold leading-tight tracking-tight text-[#F5F5F5]">
        Log in with QR Code
      </h2>
      <p className="mt-2 max-w-[280px] text-[14px] leading-6 text-[#B9BBC2]">
        Scan with your registered mobile authenticator and verify using your device passkey.
      </p>

      {status === 'starting' && (
        <div className="mt-7 flex h-[212px] w-[212px] items-center justify-center rounded-lg border border-[#34373D] bg-[#191B20] text-sm text-[#A6A6A6]">
          Generating secure QR…
        </div>
      )}

      {status === 'pending' && qrUrl && (
        <>
          <div className="mt-6 rounded-lg bg-white p-3 shadow-lg">
            <QRCodeSVG value={qrUrl} size={188} level="M" marginSize={2} />
          </div>
          <div className="mt-4 rounded-lg border border-[#3B3E44] bg-[#191B20] px-5 py-3">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-[#92969E]">PAIRING CODE</p>
            <p className="mt-1 font-mono text-[25px] font-semibold tracking-[0.24em] text-[#E8EAED]">{pairingCode}</p>
          </div>
          <p className="mt-3 text-xs text-[#A6A6A6]">Expires in {secondsLeft}s · Keep this page open.</p>
          <button type="button" onClick={cancelLogin} className="mt-3 text-xs text-[#B9BBC2] underline underline-offset-4 hover:text-white">
            Cancel QR Login
          </button>
        </>
      )}

      {status === 'selecting' && (
        <div className="mt-6 w-full max-w-[310px] text-left">
          <p className="mb-3 text-sm font-semibold text-[#E8EAED]">Select a Signal-X account</p>
          <div className="space-y-2">
            {accounts.map((account) => (
              <button
                key={account.userId}
                type="button"
                onClick={() => void selectAccount(account.userId)}
                disabled={disabled}
                className="w-full rounded-lg border border-[#3B3E44] bg-[#191B20] px-4 py-3 text-left transition hover:border-[#858B96] disabled:opacity-50"
              >
                <span className="block text-sm font-semibold text-[#E8EAED]">{account.username}</span>
                <span className="mt-1 block text-xs text-[#9AA0A6]">
                  {account.role} · {account.locationScope} · {account.locationPath}
                </span>
              </button>
            ))}
          </div>
          <button type="button" onClick={cancelLogin} className="mt-4 text-xs text-[#B9BBC2] underline underline-offset-4 hover:text-white">
            Cancel
          </button>
        </div>
      )}

      {status === 'completing' && (
        <p className="mt-7 text-sm text-[#B9BBC2]">Creating your Signal-X session…</p>
      )}

      {status === 'completed' && (
        <p className="mt-7 text-sm text-[#81C995]">Login successful. Redirecting…</p>
      )}

      {status === 'expired' && (
        <p className="mt-6 text-sm text-[#F9AB00]">This QR code expired. Generate a new one.</p>
      )}

      {status === 'cancelled' && (
        <p className="mt-6 text-sm text-[#A6A6A6]">QR Login cancelled.</p>
      )}

      {error && (
        <p role="alert" className="mt-5 max-w-[300px] text-sm text-[#F28B82]">{error}</p>
      )}

      {canRestart && (
        <button
          type="button"
          onClick={() => void startLogin()}
          disabled={disabled}
          className="mt-5 rounded-lg border border-[#4A4D54] bg-[#202226] px-4 py-2.5 text-sm font-semibold text-[#E8EAED] hover:bg-[#292C31] disabled:opacity-50"
        >
          Generate new QR code
        </button>
      )}

      <p className="mt-7 text-[11px] leading-5 text-[#858B96]">
        Your biometric verification stays on your mobile device. Signal-X receives only the WebAuthn authentication result.
      </p>
    </div>
  )
}
