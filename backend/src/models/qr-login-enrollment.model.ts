import type { PoolClient } from 'pg'
import pool from '../config/db'

export type QrEnrollmentStatus =
  | 'pending'
  | 'options_issued'
  | 'completed'
  | 'cancelled'
  | 'expired'
  | 'failed'

export interface QrEnrollmentRecord {
  id: string
  authenticatorId: string
  userId: string
  challenge: string | null
  challengeExpiresAt: Date | null
  status: QrEnrollmentStatus
  verificationAttempts: number
  expiresAt: Date
  createdAt: Date
  completedAt: Date | null
}

export interface QrEnrollmentMobileRecord extends QrEnrollmentRecord {
  webauthnUserHandle: Buffer
  authenticatorLabel: string
  authenticatorRevokedAt: Date | null
}

export interface CreateQrEnrollmentInput {
  id: string
  authenticatorId: string
  userId: string
  mobileTokenHash: string
  desktopTokenHash: string
  pairingCodeMac: string
  expiresAt: Date
}

export interface CompleteQrEnrollmentInput {
  enrollmentId: string
  mobileTokenHash: string
  pairingCodeMac: string
  userId: string
  credentialId: string
  publicKey: Uint8Array
  counter: number
  transports: string[]
  deviceType: 'singleDevice' | 'multiDevice'
  backedUp: boolean
}

interface EnrollmentDbRow {
  id: string
  authenticator_id: string
  user_id: string
  challenge: string | null
  challenge_expires_at: Date | null
  status: QrEnrollmentStatus
  verification_attempts: number | string
  expires_at: Date
  created_at: Date
  completed_at: Date | null
}

function mapEnrollment(row: EnrollmentDbRow): QrEnrollmentRecord {
  return {
    id: row.id,
    authenticatorId: row.authenticator_id,
    userId: row.user_id,
    challenge: row.challenge,
    challengeExpiresAt: row.challenge_expires_at,
    status: row.status,
    verificationAttempts: Number(row.verification_attempts),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  }
}

function validateHash(value: string, name: string): void {
  if (!/^[a-f0-9]{64}$/.test(value)) {
    throw new Error(`${name} must be a SHA-256 hex digest`)
  }
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      console.error('QR enrollment rollback failed:', rollbackError)
    }
    throw error
  } finally {
    client.release()
  }
}

export class QrLoginEnrollmentModel {
  static async create(input: CreateQrEnrollmentInput): Promise<QrEnrollmentRecord> {
    validateHash(input.mobileTokenHash, 'mobileTokenHash')
    validateHash(input.desktopTokenHash, 'desktopTokenHash')
    validateHash(input.pairingCodeMac, 'pairingCodeMac')

    return inTransaction(async (client) => {
      // Limit authenticated accounts to five enrollment starts per hour.
      // This is an additional database-backed guard beyond the short QR TTL.
      const recent = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM public.qr_login_enrollments
         WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'`,
        [input.userId]
      )
      if (Number(recent.rows[0]?.count ?? 0) >= 5) {
        throw new Error('QR enrollment rate limit reached. Try again later.')
      }

      // Only one unfinished QR enrollment per account. Cancel old attempts and
      // remove their unregistered authenticator shells to avoid orphan rows.
      await client.query(
        `WITH cancelled AS (
           UPDATE public.qr_login_enrollments
           SET status = 'cancelled', cancelled_at = NOW()
           WHERE user_id = $1 AND status IN ('pending', 'options_issued')
           RETURNING authenticator_id
         )
         DELETE FROM public.qr_login_authenticators a
         USING cancelled x
         WHERE a.id = x.authenticator_id
           AND a.revoked_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM public.qr_login_credentials c
             WHERE c.authenticator_id = a.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM public.qr_login_account_links l
             WHERE l.authenticator_id = a.id
           )`,
        [input.userId]
      )

      const result = await client.query<EnrollmentDbRow>(
        `
          INSERT INTO public.qr_login_enrollments (
            id, authenticator_id, user_id, mobile_token_hash,
            desktop_token_hash, pairing_code_mac, expires_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id, authenticator_id, user_id, challenge,
                    challenge_expires_at, status, verification_attempts,
                    expires_at, created_at, completed_at
        `,
        [
          input.id,
          input.authenticatorId,
          input.userId,
          input.mobileTokenHash,
          input.desktopTokenHash,
          input.pairingCodeMac,
          input.expiresAt,
        ]
      )
      return mapEnrollment(result.rows[0])
    })
  }

  static async findForMobile(
    enrollmentId: string,
    mobileTokenHash: string,
    pairingCodeMac: string
  ): Promise<QrEnrollmentMobileRecord | null> {
    validateHash(mobileTokenHash, 'mobileTokenHash')
    validateHash(pairingCodeMac, 'pairingCodeMac')

    const result = await pool.query(
      `
        SELECT e.id, e.authenticator_id, e.user_id, e.challenge,
               e.challenge_expires_at, e.status, e.verification_attempts,
               e.expires_at, e.created_at, e.completed_at,
               a.webauthn_user_handle, a.label AS authenticator_label,
               a.revoked_at AS authenticator_revoked_at
        FROM public.qr_login_enrollments e
        JOIN public.qr_login_authenticators a ON a.id = e.authenticator_id
        WHERE e.id = $1
          AND e.mobile_token_hash = $2
          AND e.pairing_code_mac = $3
          AND e.status IN ('pending', 'options_issued')
          AND e.expires_at > NOW()
          AND a.revoked_at IS NULL
        LIMIT 1
      `,
      [enrollmentId, mobileTokenHash, pairingCodeMac]
    )

    const row = result.rows[0]
    if (!row) return null
    return {
      ...mapEnrollment(row),
      webauthnUserHandle: Buffer.from(row.webauthn_user_handle),
      authenticatorLabel: row.authenticator_label,
      authenticatorRevokedAt: row.authenticator_revoked_at,
    }
  }

  /**
   * Stores one challenge for this enrollment. Repeated options calls reuse
   * the same live challenge; an expired challenge requires a new enrollment.
   */
  static async issueChallenge(input: {
    enrollmentId: string
    mobileTokenHash: string
    pairingCodeMac: string
    challenge: string
    challengeExpiresAt: Date
  }): Promise<{ challenge: string; challengeExpiresAt: Date } | null> {
    validateHash(input.mobileTokenHash, 'mobileTokenHash')
    validateHash(input.pairingCodeMac, 'pairingCodeMac')

    return inTransaction(async (client) => {
      const selected = await client.query(
        `
          SELECT challenge, challenge_expires_at, expires_at, status
          FROM public.qr_login_enrollments
          WHERE id = $1
            AND mobile_token_hash = $2
            AND pairing_code_mac = $3
            AND status IN ('pending', 'options_issued')
            AND expires_at > NOW()
          FOR UPDATE
        `,
        [input.enrollmentId, input.mobileTokenHash, input.pairingCodeMac]
      )

      const row = selected.rows[0]
      if (!row) return null

      if (row.challenge && row.challenge_expires_at &&
          new Date(row.challenge_expires_at).getTime() > Date.now()) {
        return {
          challenge: row.challenge as string,
          challengeExpiresAt: new Date(row.challenge_expires_at),
        }
      }

      // Do not replace an expired challenge; force a fresh enrollment ceremony.
      if (row.challenge) return null

      const expiry = new Date(
        Math.min(
          input.challengeExpiresAt.getTime(),
          new Date(row.expires_at).getTime()
        )
      )

      const updated = await client.query(
        `
          UPDATE public.qr_login_enrollments
          SET challenge = $4,
              challenge_expires_at = $5,
              status = 'options_issued'
          WHERE id = $1
            AND mobile_token_hash = $2
            AND pairing_code_mac = $3
            AND challenge IS NULL
            AND expires_at > NOW()
          RETURNING challenge, challenge_expires_at
        `,
        [input.enrollmentId, input.mobileTokenHash, input.pairingCodeMac, input.challenge, expiry]
      )

      if (!updated.rows[0]) return null
      return {
        challenge: updated.rows[0].challenge as string,
        challengeExpiresAt: new Date(updated.rows[0].challenge_expires_at),
      }
    })
  }

  static async recordFailedAttempt(
    enrollmentId: string,
    mobileTokenHash: string,
    pairingCodeMac: string
  ): Promise<number | null> {
    validateHash(mobileTokenHash, 'mobileTokenHash')
    validateHash(pairingCodeMac, 'pairingCodeMac')
    const result = await pool.query<{ verification_attempts: number }>(
      `
        UPDATE public.qr_login_enrollments
        SET verification_attempts = verification_attempts + 1,
            status = CASE WHEN verification_attempts + 1 >= 5 THEN 'failed' ELSE status END
        WHERE id = $1 AND mobile_token_hash = $2 AND pairing_code_mac = $3
          AND status = 'options_issued' AND expires_at > NOW()
          AND verification_attempts < 5
        RETURNING verification_attempts
      `,
      [enrollmentId, mobileTokenHash, pairingCodeMac]
    )
    return result.rows[0]?.verification_attempts ?? null
  }

  /**
   * Atomically inserts the first QR credential, links its creator's account,
   * and consumes the enrollment. No partial credential/link is left behind.
   */
  static async completeRegistration(input: CompleteQrEnrollmentInput): Promise<void> {
    validateHash(input.mobileTokenHash, 'mobileTokenHash')
    validateHash(input.pairingCodeMac, 'pairingCodeMac')

    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(input.credentialId)) {
      throw new Error('Invalid WebAuthn credential ID')
    }
    if (!(input.publicKey instanceof Uint8Array) || input.publicKey.byteLength === 0) {
      throw new Error('Invalid WebAuthn public key')
    }
    if (!Number.isSafeInteger(input.counter) || input.counter < 0) {
      throw new Error('Invalid WebAuthn counter')
    }
    if (!['singleDevice', 'multiDevice'].includes(input.deviceType)) {
      throw new Error('Invalid WebAuthn credential device type')
    }

    await inTransaction(async (client) => {
      const enrollmentResult = await client.query(
        `
          SELECT id, authenticator_id, user_id, challenge, challenge_expires_at
          FROM public.qr_login_enrollments
          WHERE id = $1
            AND mobile_token_hash = $2
            AND pairing_code_mac = $3
            AND status = 'options_issued'
            AND expires_at > NOW()
            AND challenge IS NOT NULL
            AND challenge_expires_at > NOW()
          FOR UPDATE
        `,
        [input.enrollmentId, input.mobileTokenHash, input.pairingCodeMac]
      )
      const enrollment = enrollmentResult.rows[0]
      if (!enrollment) throw new Error('Enrollment expired, already used, or invalid')
      if (enrollment.user_id !== input.userId) throw new Error('Enrollment owner mismatch')

      const authResult = await client.query(
        `
          SELECT id, created_by_user_id
          FROM public.qr_login_authenticators
          WHERE id = $1 AND revoked_at IS NULL
          FOR UPDATE
        `,
        [enrollment.authenticator_id]
      )
      const authenticator = authResult.rows[0]
      if (!authenticator || authenticator.created_by_user_id !== input.userId) {
        throw new Error('QR authenticator owner mismatch')
      }

      await client.query(
        `
          INSERT INTO public.qr_login_credentials (
            authenticator_id, credential_id, public_key, counter,
            transports, credential_device_type, credential_backed_up
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        `,
        [
          enrollment.authenticator_id,
          input.credentialId,
          Buffer.from(input.publicKey),
          input.counter,
          Array.isArray(input.transports)
            ? [...new Set(input.transports.filter((value) =>
                ['ble', 'hybrid', 'internal', 'nfc', 'usb', 'smart-card'].includes(value)
              ))].slice(0, 8)
            : [],
          input.deviceType,
          input.backedUp,
        ]
      )

      await client.query(
        `
          INSERT INTO public.qr_login_account_links (
            authenticator_id, user_id, linked_by_user_id
          ) VALUES ($1, $2, $2)
          ON CONFLICT (authenticator_id, user_id)
          WHERE revoked_at IS NULL
          DO NOTHING
        `,
        [enrollment.authenticator_id, input.userId]
      )

      await client.query(
        `UPDATE public.qr_login_authenticators
         SET last_used_at = NOW()
         WHERE id = $1`,
        [enrollment.authenticator_id]
      )

      const consumed = await client.query(
        `
          UPDATE public.qr_login_enrollments
          SET status = 'completed', completed_at = NOW()
          WHERE id = $1 AND status = 'options_issued'
          RETURNING id
        `,
        [input.enrollmentId]
      )
      if (consumed.rowCount !== 1) throw new Error('Enrollment could not be consumed')
    })
  }

  static async findForDesktop(
    enrollmentId: string,
    desktopTokenHash: string
  ): Promise<QrEnrollmentRecord | null> {
    validateHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query<EnrollmentDbRow>(
      `
        SELECT id, authenticator_id, user_id, challenge,
               challenge_expires_at, status, verification_attempts,
               expires_at, created_at, completed_at
        FROM public.qr_login_enrollments
        WHERE id = $1 AND desktop_token_hash = $2
        LIMIT 1
      `,
      [enrollmentId, desktopTokenHash]
    )
    return result.rows[0] ? mapEnrollment(result.rows[0]) : null
  }

  static async cancelForDesktop(
    enrollmentId: string,
    desktopTokenHash: string
  ): Promise<boolean> {
    validateHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query(
      `
        UPDATE public.qr_login_enrollments
        SET status = 'cancelled', cancelled_at = NOW()
        WHERE id = $1 AND desktop_token_hash = $2
          AND status IN ('pending', 'options_issued')
          AND expires_at > NOW()
        RETURNING id
      `,
      [enrollmentId, desktopTokenHash]
    )
    return result.rowCount === 1
  }
}
