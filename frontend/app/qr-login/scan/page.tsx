'use client'

import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import { useEffect, useState } from 'react'

type MobileOptionsResponse = {
  success?: boolean
  options?: PublicKeyCredentialRequestOptionsJSON
  error?: string
}

type MobileVerifyResponse = {
  success?: boolean
  verified?: boolean
  error?: string
}

type ScanStatus = 'loading' | 'ready' | 'verifying' | 'completed' | 'error'

export default function QrLoginScanPage() {
  const [transactionId, setTransactionId] = useState('')
  const [mobileToken, setMobileToken] = useState('')
  const [pairingCode, setPairingCode] = useState('')
  const [options, setOptions] = useState<PublicKeyCredentialRequestOptionsJSON | null>(null)
  const [status, setStatus] = useState<ScanStatus>('loading')
  const [error, setError] = useState('')

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1))
    const id = params.get('transaction') ?? ''
    const token = params.get('token') ?? ''
    const code = params.get('code') ?? ''

    // Remove transaction secrets from browser history/address bar immediately.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)

    if (!/^[0-9a-f-]{36}$/i.test(id) || token.length < 40 || !/^\d{6}$/.test(code)) {
      setError('This QR Login link is invalid. Scan a fresh QR code from your Signal-X desktop.')
      setStatus('error')
      return
    }

    setTransactionId(id)
    setMobileToken(token)
    setPairingCode(code)

    const loadOptions = async () => {
      try {
        const response = await fetch('/api/auth/qr-login/mobile-options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transactionId: id, mobileToken: token, pairingCode: code }),
          cache: 'no-store',
        })
        const result = (await response.json().catch(() => ({}))) as MobileOptionsResponse
        if (!response.ok || !result.options) {
          throw new Error(result.error || 'Unable to prepare mobile passkey authentication.')
        }
        setOptions(result.options)
        setStatus('ready')
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to prepare mobile passkey authentication.')
        setStatus('error')
      }
    }

    void loadOptions()
  }, [])

  const verifyOnDevice = async () => {
    if (!options || status !== 'ready') return
    if (!window.isSecureContext) {
      setError('Passkey authentication requires HTTPS.')
      setStatus('error')
      return
    }

    setError('')
    setStatus('verifying')

    try {
      // This call happens directly in the user's click handler so the browser
      // can open its native passkey / biometric prompt.
      const assertion = await startAuthentication({ optionsJSON: options })

      const response = await fetch('/api/auth/qr-login/mobile-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId, mobileToken, pairingCode, assertion }),
        cache: 'no-store',
      })
      const result = (await response.json().catch(() => ({}))) as MobileVerifyResponse
      if (!response.ok || !result.verified) {
        throw new Error(result.error || 'Mobile passkey verification failed.')
      }

      setStatus('completed')
      setMobileToken('')
      setTransactionId('')
      setPairingCode('')
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setError('Passkey verification was cancelled or timed out. You can retry while this QR request is valid.')
        setStatus('ready')
      } else {
        setError(err instanceof Error ? err.message : 'Mobile passkey verification failed.')
        setStatus('error')
      }
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#101114] px-4 py-10 text-[#E8EAED]">
      <section className="w-full max-w-md rounded-xl border border-[#30343B] bg-[#191B20] p-7 shadow-2xl">
        <div className="text-center">
          <p className="text-xs font-semibold tracking-[0.2em] text-[#A6A6A6]">SIGNAL-X</p>
          <h1 className="mt-3 text-2xl font-bold">QR Login Verification</h1>
          <p className="mt-2 text-sm leading-6 text-[#A6A6A6]">
            Verify this login using the mobile authenticator registered to your Signal-X accounts.
          </p>
        </div>

        {status === 'loading' && (
          <p className="mt-7 text-center text-sm text-[#A6A6A6]">Preparing secure verification…</p>
        )}

        {status === 'ready' && (
          <div className="mt-7 rounded-lg border border-[#3B3E44] bg-[#111317] p-5 text-center">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#92969E]">
              Confirm this code matches your desktop
            </p>
            <p className="mt-3 font-mono text-3xl font-bold tracking-[0.25em] text-[#E8EAED]">
              {pairingCode}
            </p>
            <p className="mt-4 text-sm leading-6 text-[#A6A6A6]">
              After confirming the code, continue with your device passkey. Your fingerprint or face data remains on this device.
            </p>
            <button
              type="button"
              onClick={() => void verifyOnDevice()}
              disabled={!options}
              className="mt-6 w-full rounded-lg bg-[#30343B] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#41464F] disabled:opacity-50"
            >
              Verify with passkey
            </button>
          </div>
        )}

        {status === 'verifying' && (
          <p className="mt-7 text-center text-sm text-[#A6A6A6]">Waiting for device authentication…</p>
        )}

        {status === 'completed' && (
          <div className="mt-7 rounded-lg border border-[#245C3A] bg-[#10271B] p-5 text-center">
            <p className="font-semibold text-[#81C995]">Mobile verification successful</p>
            <p className="mt-2 text-sm leading-6 text-[#B9C8BC]">
              Return to your desktop. Your linked Signal-X accounts will appear there for selection.
            </p>
          </div>
        )}

        {error && (
          <div role="alert" className="mt-7 rounded-lg border border-[#7A3434] bg-[#351B1B] p-4 text-sm text-[#F28B82]">
            {error}
          </div>
        )}

        <p className="mt-7 text-center text-[11px] leading-5 text-[#858B96]">
          Signal-X does not receive or store your fingerprint, face data, or device PIN.
        </p>
      </section>
    </main>
  )
}
