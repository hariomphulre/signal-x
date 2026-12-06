'use client'

import { useAuth } from '@/context/AuthContext'
import { usePathname, useRouter } from 'next/navigation'
import React, { useEffect, useState } from 'react'

const PUBLIC_PATHS = ['/login', '/verify']

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuth()
  const pathname = usePathname()
  const router = useRouter()
  const [securityChecked, setSecurityChecked] = useState(false)
  const [securityVerified, setSecurityVerified] = useState(false)
  const isVerification = pathname === '/verify' || pathname.startsWith('/verify/')
  const isPublic = PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  )

  useEffect(() => {
    if (isVerification) {
      setSecurityChecked(true)
      return
    }

    let cancelled = false
    fetch('/api/turnstile/status', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { verified?: boolean }) => {
        if (!cancelled) {
          setSecurityVerified(data.verified === true)
          setSecurityChecked(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSecurityVerified(false)
          setSecurityChecked(true)
        }
      })

    return () => {
      cancelled = true
    }
  }, [isVerification, pathname])

  useEffect(() => {
    if (loading || !securityChecked) return

    if (!isVerification && !securityVerified) {
      const next = pathname === '/' ? '/login' : pathname
      router.replace(`/verify?next=${encodeURIComponent(next)}`)
      return
    }

    if (isAuthenticated && pathname === '/login') {
      router.replace('/analytics')
    } else if (!isAuthenticated && !isPublic) {
      router.replace('/login')
    }
  }, [loading, isAuthenticated, isPublic, pathname, router, securityChecked, securityVerified, isVerification])

  if (loading || (!isVerification && !securityChecked)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#131314]">
        <div className="w-8 h-8 border-4 border-[#3c4043] border-t-[#8AB4F8] rounded-full animate-spin" />
      </div>
    )
  }

  if (!isVerification && (!securityVerified || (!isAuthenticated && !isPublic))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#131314]">
        <div className="w-8 h-8 border-4 border-[#3c4043] border-t-[#8AB4F8] rounded-full animate-spin" />
      </div>
    )
  }

  return <>{children}</>
}
