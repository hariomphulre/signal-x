'use client'

import { useAuth } from '@/context/AuthContext'
import QrAuthenticatorEnrollment from '@/components/security/QrAuthenticatorEnrollment'

export default function SecurityPage() {
  const { session, loading, isAuthenticated } = useAuth()

  if (loading) {
    return <div>Loading...</div>
  }

  if (!isAuthenticated || !session?.sessionId || session.isGuest) {
    return <div>Please log in with a registered account.</div>
  }

  return (
    <main>
      <h1>Security Settings</h1>

      <section>
        <h2>QR Login Authenticator</h2>
        <p>
          Register your mobile device to log in to Signal-X by scanning a QR
          code and verifying with your device.
        </p>

        <QrAuthenticatorEnrollment sessionId={session.sessionId} />
      </section>
    </main>
  )
}