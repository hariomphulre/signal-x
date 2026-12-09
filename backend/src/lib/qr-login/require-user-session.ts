import type { NextRequest } from 'next/server'
import pool from '@/src/config/db'

export interface AuthenticatedQrEnrollmentUser {
  id: string
  username: string
}

/**
 * Validates the existing Signal-X session against user_sessions.
 * The browser sends the sessionId as a Bearer token over HTTPS.
 * Never accept a userId supplied in the request body for enrollment.
 */
export async function getAuthenticatedQrEnrollmentUser(
  request: NextRequest
): Promise<AuthenticatedQrEnrollmentUser | null> {
  const authorization = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+(.+)$/i.exec(authorization)
  const sessionId = match?.[1]?.trim()

  if (!sessionId || sessionId.length > 128) return null

  const result = await pool.query<AuthenticatedQrEnrollmentUser>(
    `
      SELECT u.id, u.username
      FROM public.user_sessions s
      JOIN public.users u ON u.id = s.user_id
      WHERE s.session_id = $1
        AND s.is_active = TRUE
        AND s.expires_at > NOW()
        AND u.id <> 'user_guest'
      LIMIT 1
    `,
    [sessionId]
  )

  return result.rows[0] ?? null
}
