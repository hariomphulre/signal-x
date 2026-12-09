'use client'

import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser'
import { useEffect, useState } from 'react'

type EnrollmentOptionsResponse = {
  success?: boolean
  options?: PublicKeyCredentialCreationOptionsJSON
  error?: string
}

export default function QrLoginEnrollmentPage() {
  const [enrollmentId, setEnrollmentId] = useState('')
  const [mobileToken, setMobileToken] = useState('')
  const [pairingCode, setPairingCode] = useState('')
  const [options, setOptions] = useState<PublicKeyCredentialCreationOptionsJSON | null>(null)
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [registering, setRegistering] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    // The QR contains credentials in the URL fragment. Fragments are not sent
    // to the web server or included in HTTP referrer headers. Remove it promptly.
    const params = new URLSearchParams(window.location.hash.slice(1))
    const id = params.get('enrollment') ?? ''
    const token = params.get('token') ?? ''
    const code = params.get('code') ?? ''
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)

    if (!/^[0-9a-f-]{36}$/i.test(id) || token.length < 40 || !/^\d{6}$/.test(code)) {
      setError('This QR enrollment link is invalid. Scan the QR code again from Signal-X.')
      setLoadingOptions(false)
      return
    }

    setEnrollmentId(id)
    setMobileToken(token)
    setPairingCode(code)

    const loadOptions = async () => {
      try {
        const response = await fetch('/api/auth/qr-enrollment/options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enrollmentId: id, mobileToken: token, pairingCode: code }),
          cache: 'no-store',
        })
        const result = await response.json().catch(() => ({})) as EnrollmentOptionsResponse
        if (!response.ok || !result.options) {
          throw new Error(result.error || 'Unable to prepare passkey registration.')
        }
        setOptions(result.options)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to prepare passkey registration.')
      } finally {
        setLoadingOptions(false)
      }
    }

    void loadOptions()
  }, [])

  const registerPasskey = async () => {
    if (!options || registering || completed) return
    if (!window.isSecureContext) {
      setError('Passkey registration requires HTTPS.')
      return
    }

    setRegistering(true)
    setError('')

    try {
      // Call from the user's button gesture; this invokes the device authenticator.
      const registrationResponse = await startRegistration({ optionsJSON: options })

      const response = await fetch('/api/auth/qr-enrollment/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enrollmentId,
          mobileToken,
          pairingCode,
          registrationResponse,
        }),
        cache: 'no-store',
      })

      const result = await response.json().catch(() => ({})) as { success?: boolean; error?: string }
      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Passkey registration failed.')
      }

      setCompleted(true)
      setMobileToken('')
      setEnrollmentId('')
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') {
        setError('Passkey registration was cancelled or timed out. You can retry while the QR code is valid.')
      } else {
        setError(err instanceof Error ? err.message : 'Passkey registration failed.')
      }
    } finally {
      setRegistering(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#101114] px-4 py-10 text-[#F5F5F5]">
      <section className="w-full max-w-md rounded-xl border border-[#292B30] bg-[#24262B] p-7 shadow-2xl">
        <div className="text-center">
          <p className="text-sm font-semibold tracking-wide text-[#AECBFA]">SIGNAL-X</p>
          <h1 className="mt-3 text-2xl font-bold">Register QR Login</h1>
          <p className="mt-2 text-sm leading-6 text-[#B9BBC2]">
            Register this mobile device as a Signal-X QR Login authenticator.
          </p>
        </div>

        {loadingOptions && (
          <p className="mt-7 text-center text-sm text-[#A6A6A6]">Preparing secure passkey registration…</p>
        )}

        {!loadingOptions && !error && !completed && (
          <div className="mt-7 rounded-lg border border-[#3B4655] bg-[#17191D] p-4 text-center">
            <p className="text-xs uppercase tracking-wider text-[#9AA0A6]">Confirm this pairing code matches your desktop</p>
            <p className="mt-2 font-mono text-3xl font-bold tracking-[0.25em] text-[#AECBFA]">{pairingCode}</p>
            <p className="mt-4 text-sm text-[#B9BBC2]">
              Your phone will ask you to verify locally using its supported biometric or device screen-lock method.
            </p>
            <button
              type="button"
              onClick={registerPasskey}
              disabled={!options || registering}
              className="mt-6 w-full rounded-lg bg-[#263850] px-4 py-3 text-sm font-semibold text-white hover:bg-[#314968] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {registering ? 'Registering passkey…' : 'Verify and register this device'}
            </button>
          </div>
        )}

        {error && (
          <div role="alert" className="mt-6 rounded-lg border border-[#7A3434] bg-[#351B1B] p-3 text-sm text-[#F28B82]">
            {error}
          </div>
        )}

        {completed && (
          <div className="mt-7 rounded-lg border border-[#245C3A] bg-[#10271B] p-4 text-center">
            <p className="font-semibold text-[#81C995]">Authenticator registered</p>
            <p className="mt-2 text-sm text-[#B9C8BC]">This device is now linked to your Signal-X account. Return to your desktop.</p>
          </div>
        )}

        <p className="mt-7 text-center text-xs text-[#858B96]">
          Signal-X never receives or stores your fingerprint or face data.
        </p>
      </section>
    </main>
  )
}
