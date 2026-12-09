import { randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import pool from '../config/db'

export type QrLoginTransactionStatus =
  | 'pending'
  | 'mobile_verified'
  | 'completing'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'expired'

export type QrLoginPurpose = 'login' | 'link'
export type QrCredentialDeviceType = 'singleDevice' | 'multiDevice'

export interface QrLoginAuthenticator {
  id: string
  webauthnUserHandle: Buffer
  label: string
  createdByUserId: string
  createdAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
}

export interface QrLoginCredential {
  id: string
  authenticatorId: string
  credentialId: string
  publicKey: Buffer
  counter: number
  transports: string[]
  deviceType: QrCredentialDeviceType | null
  backedUp: boolean
  createdAt: Date
  lastUsedAt: Date | null
  revokedAt: Date | null
}

export interface QrLoginCredentialWithAuthenticator extends QrLoginCredential {
  webauthnUserHandle: Buffer
  authenticatorLabel: string
}

export interface QrLinkedAccount {
  userId: string
  username: string
  role: string
  roles: string[]
  locationScope: string
  locationPath: string
  linkedAt: Date
}

export interface QrLoginTransaction {
  id: string
  purpose: QrLoginPurpose
  status: QrLoginTransactionStatus
  requestedUserId: string | null
  challenge: string | null
  challengeExpiresAt: Date | null
  authenticatorId: string | null
  selectedUserId: string | null
  attempts: number
  expiresAt: Date
  createdAt: Date
  scannedAt: Date | null
  verifiedAt: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  pairingCodeMac?: string
}

interface CreateTransactionInput {
  id: string
  mobileTokenHash: string
  desktopTokenHash: string
  pairingCodeMac: string
  expiresAt: Date
  purpose?: QrLoginPurpose
  requestedUserId?: string | null
}

interface SaveCredentialInput {
  authenticatorId: string
  credentialId: string
  publicKey: Uint8Array
  counter: number
  transports?: string[]
  deviceType?: QrCredentialDeviceType | null
  backedUp?: boolean
}

interface TransactionDbRow {
  id: string
  purpose: QrLoginPurpose
  status: QrLoginTransactionStatus
  requested_user_id: string | null
  challenge: string | null
  challenge_expires_at: Date | null
  authenticator_id: string | null
  selected_user_id: string | null
  attempts: number | string
  expires_at: Date
  created_at: Date
  scanned_at: Date | null
  verified_at: Date | null
  completed_at: Date | null
  cancelled_at: Date | null
  pairing_code_mac?: string
}

interface CredentialDbRow {
  id: string
  authenticator_id: string
  credential_id: string
  public_key: Buffer
  counter: string | number
  transports: string[] | null
  credential_device_type: QrCredentialDeviceType | null
  credential_backed_up: boolean
  created_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
  webauthn_user_handle?: Buffer
  authenticator_label?: string
}

const TOKEN_HASH_RE = /^[a-f0-9]{64}$/
const MAX_TRANSACTION_TTL_MS = 3 * 60 * 1000
const ALLOWED_TRANSPORTS = new Set([
  'ble',
  'hybrid',
  'internal',
  'nfc',
  'usb',
  'smart-card',
])

function assertUserId(value: string, field: string): void {
  if (typeof value !== 'string' || !value.trim() || value.length > 50) {
    throw new Error(`${field} must be a non-empty string of at most 50 characters`)
  }
}

function assertTokenHash(value: string, field: string): void {
  if (!TOKEN_HASH_RE.test(value)) {
    throw new Error(`${field} must be a 64-character lowercase SHA-256 hex digest`)
  }
}

function normalizeLabel(label?: string): string {
  const normalized = (label ?? 'Signal-X Mobile').trim()
  if (!normalized || normalized.length > 100) {
    throw new Error('Authenticator label must contain 1 to 100 characters')
  }
  return normalized
}

function normalizeTransports(transports?: string[]): string[] {
  if (!Array.isArray(transports)) return []
  return [...new Set(transports.filter((value) => ALLOWED_TRANSPORTS.has(value)))].slice(0, 8)
}

function toSafeCounter(value: string | number): number {
  const counter = Number(value)
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new Error('Stored WebAuthn counter is invalid')
  }
  return counter
}

function mapAuthenticator(row: {
  id: string
  webauthn_user_handle: Buffer
  label: string
  created_by_user_id: string
  created_at: Date
  last_used_at: Date | null
  revoked_at: Date | null
}): QrLoginAuthenticator {
  return {
    id: row.id,
    webauthnUserHandle: Buffer.from(row.webauthn_user_handle),
    label: row.label,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  }
}

function mapCredential(row: CredentialDbRow): QrLoginCredential {
  return {
    id: row.id,
    authenticatorId: row.authenticator_id,
    credentialId: row.credential_id,
    publicKey: Buffer.from(row.public_key),
    counter: toSafeCounter(row.counter),
    transports: row.transports ?? [],
    deviceType: row.credential_device_type,
    backedUp: row.credential_backed_up,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  }
}

function mapTransaction(row: TransactionDbRow): QrLoginTransaction {
  return {
    id: row.id,
    purpose: row.purpose,
    status: row.status,
    requestedUserId: row.requested_user_id,
    challenge: row.challenge,
    challengeExpiresAt: row.challenge_expires_at,
    authenticatorId: row.authenticator_id,
    selectedUserId: row.selected_user_id,
    attempts: Number(row.attempts),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    scannedAt: row.scanned_at,
    verifiedAt: row.verified_at,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    ...(row.pairing_code_mac ? { pairingCodeMac: row.pairing_code_mac } : {}),
  }
}

async function inTransaction<T>(
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      console.error('QR Login transaction rollback failed:', rollbackError)
    }
    throw error
  } finally {
    client.release()
  }
}

export class QrLoginModel {
  /** Create an authenticator shell for a logged-in, non-guest account. */
  static async createAuthenticator(
    createdByUserId: string,
    label = 'Signal-X Mobile'
  ): Promise<QrLoginAuthenticator> {
    assertUserId(createdByUserId, 'createdByUserId')
    const userHandle = randomBytes(32)

    const result = await pool.query(
      `
        INSERT INTO public.qr_login_authenticators (
          webauthn_user_handle, label, created_by_user_id
        )
        SELECT $1, $2, u.id
        FROM public.users u
        WHERE u.id = $3 AND u.id <> 'user_guest'
        RETURNING id, webauthn_user_handle, label,
                  created_by_user_id, created_at, last_used_at, revoked_at
      `,
      [userHandle, normalizeLabel(label), createdByUserId]
    )

    if (!result.rows[0]) {
      throw new Error('User not found or guest accounts cannot enroll QR Login')
    }
    return mapAuthenticator(result.rows[0])
  }

  /** Remove an abandoned enrollment shell only when it has no credentials or links. */
  static async deleteUnregisteredAuthenticator(
    authenticatorId: string,
    creatorUserId: string
  ): Promise<boolean> {
    assertUserId(creatorUserId, 'creatorUserId')
    const result = await pool.query(
      `
        DELETE FROM public.qr_login_authenticators a
        WHERE a.id = $1
          AND a.created_by_user_id = $2
          AND a.revoked_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.qr_login_credentials c
            WHERE c.authenticator_id = a.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.qr_login_account_links l
            WHERE l.authenticator_id = a.id
          )
        RETURNING a.id
      `,
      [authenticatorId, creatorUserId]
    )
    return result.rowCount === 1
  }

  static async findAuthenticatorById(
    authenticatorId: string
  ): Promise<QrLoginAuthenticator | null> {
    const result = await pool.query(
      `
        SELECT id, webauthn_user_handle, label, created_by_user_id,
               created_at, last_used_at, revoked_at
        FROM public.qr_login_authenticators
        WHERE id = $1
        LIMIT 1
      `,
      [authenticatorId]
    )
    return result.rows[0] ? mapAuthenticator(result.rows[0]) : null
  }

  /** Atomically stores the initial credential and creator-account link. */
  static async saveFirstCredentialAndLinkAccount(input: SaveCredentialInput & {
    accountUserId: string
  }): Promise<QrLoginCredential> {
    assertUserId(input.accountUserId, 'accountUserId')
    this.validateCredentialInput(input)

    return inTransaction(async (client) => {
      const authResult = await client.query(
        `
          SELECT id, created_by_user_id
          FROM public.qr_login_authenticators
          WHERE id = $1 AND revoked_at IS NULL
          FOR UPDATE
        `,
        [input.authenticatorId]
      )
      const auth = authResult.rows[0] as
        | { id: string; created_by_user_id: string }
        | undefined

      if (!auth) throw new Error('QR Login authenticator does not exist or is revoked')
      if (auth.created_by_user_id !== input.accountUserId) {
        throw new Error('Only the account that created this authenticator can complete initial enrollment')
      }

      const credential = await this.insertCredential(client, input)
      await client.query(
        `
          INSERT INTO public.qr_login_account_links (
            authenticator_id, user_id, linked_by_user_id
          ) VALUES ($1, $2, $2)
          ON CONFLICT (authenticator_id, user_id)
          WHERE revoked_at IS NULL
          DO NOTHING
        `,
        [input.authenticatorId, input.accountUserId]
      )
      return mapCredential(credential)
    })
  }

  /** Add a further discoverable credential to an existing QR identity. */
  static async addCredential(input: SaveCredentialInput): Promise<QrLoginCredential> {
    this.validateCredentialInput(input)
    return inTransaction(async (client) => {
      const auth = await client.query(
        `SELECT id FROM public.qr_login_authenticators
         WHERE id = $1 AND revoked_at IS NULL FOR UPDATE`,
        [input.authenticatorId]
      )
      if (!auth.rows[0]) throw new Error('QR Login authenticator does not exist or is revoked')
      return mapCredential(await this.insertCredential(client, input))
    })
  }

  private static validateCredentialInput(input: SaveCredentialInput): void {
    if (!input.authenticatorId) throw new Error('authenticatorId is required')
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(input.credentialId)) {
      throw new Error('credentialId must be a valid Base64URL credential ID')
    }
    if (!(input.publicKey instanceof Uint8Array) || input.publicKey.byteLength === 0) {
      throw new Error('A valid WebAuthn public key is required')
    }
    if (!Number.isSafeInteger(input.counter) || input.counter < 0) {
      throw new Error('WebAuthn counter must be a non-negative safe integer')
    }
    if (input.deviceType !== undefined && input.deviceType !== null &&
        input.deviceType !== 'singleDevice' && input.deviceType !== 'multiDevice') {
      throw new Error('Invalid WebAuthn credential device type')
    }
  }

  private static async insertCredential(
    client: PoolClient,
    input: SaveCredentialInput
  ): Promise<CredentialDbRow> {
    const result = await client.query<CredentialDbRow>(
      `
        INSERT INTO public.qr_login_credentials (
          authenticator_id, credential_id, public_key, counter,
          transports, credential_device_type, credential_backed_up
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, authenticator_id, credential_id, public_key, counter,
                  transports, credential_device_type, credential_backed_up,
                  created_at, last_used_at, revoked_at
      `,
      [
        input.authenticatorId,
        input.credentialId,
        Buffer.from(input.publicKey),
        input.counter,
        normalizeTransports(input.transports),
        input.deviceType ?? null,
        input.backedUp ?? false,
      ]
    )
    return result.rows[0]
  }

  /** Link an additional account after its own session and mobile proof are verified. */
  static async linkAccount(
    authenticatorId: string,
    userId: string,
    linkedByUserId: string
  ): Promise<void> {
    assertUserId(userId, 'userId')
    assertUserId(linkedByUserId, 'linkedByUserId')
    if (userId !== linkedByUserId) throw new Error('An account can only authorize linking itself')

    await inTransaction(async (client) => {
      const auth = await client.query(
        `SELECT id FROM public.qr_login_authenticators
         WHERE id = $1 AND revoked_at IS NULL FOR UPDATE`,
        [authenticatorId]
      )
      if (!auth.rows[0]) throw new Error('QR Login authenticator does not exist or is revoked')

      const credential = await client.query(
        `SELECT 1 FROM public.qr_login_credentials
         WHERE authenticator_id = $1 AND revoked_at IS NULL LIMIT 1`,
        [authenticatorId]
      )
      if (!credential.rows[0]) throw new Error('QR Login authenticator has no active credential')

      const linked = await client.query(
        `
          INSERT INTO public.qr_login_account_links (
            authenticator_id, user_id, linked_by_user_id
          )
          SELECT $1, u.id, $3
          FROM public.users u
          WHERE u.id = $2 AND u.id <> 'user_guest'
          ON CONFLICT (authenticator_id, user_id)
          WHERE revoked_at IS NULL
          DO UPDATE SET linked_by_user_id = EXCLUDED.linked_by_user_id,
                        linked_at = NOW()
          RETURNING id
        `,
        [authenticatorId, userId, linkedByUserId]
      )
      if (!linked.rows[0]) throw new Error('Account not found or guest accounts cannot use QR Login')
    })
  }

  static async getLinkedAccounts(authenticatorId: string): Promise<QrLinkedAccount[]> {
    const result = await pool.query(
      `
        SELECT u.id AS user_id, u.username, u.role, u.roles,
               u.location_scope, u.location_path, l.linked_at
        FROM public.qr_login_account_links l
        JOIN public.users u ON u.id = l.user_id
        JOIN public.qr_login_authenticators a ON a.id = l.authenticator_id
        WHERE l.authenticator_id = $1
          AND l.revoked_at IS NULL AND a.revoked_at IS NULL
          AND u.id <> 'user_guest'
          AND EXISTS (
            SELECT 1 FROM public.qr_login_credentials c
            WHERE c.authenticator_id = a.id AND c.revoked_at IS NULL
          )
        ORDER BY l.linked_at DESC, u.username ASC
      `,
      [authenticatorId]
    )
    return result.rows.map((row) => ({
      userId: row.user_id as string,
      username: row.username as string,
      role: row.role as string,
      roles: Array.isArray(row.roles) ? row.roles : [],
      locationScope: row.location_scope as string,
      locationPath: row.location_path as string,
      linkedAt: row.linked_at as Date,
    }))
  }

  static async isAccountLinked(authenticatorId: string, userId: string): Promise<boolean> {
    const result = await pool.query(
      `
        SELECT 1
        FROM public.qr_login_account_links l
        JOIN public.qr_login_authenticators a ON a.id = l.authenticator_id
        WHERE l.authenticator_id = $1 AND l.user_id = $2
          AND l.revoked_at IS NULL AND a.revoked_at IS NULL
          AND EXISTS (
            SELECT 1 FROM public.qr_login_credentials c
            WHERE c.authenticator_id = a.id AND c.revoked_at IS NULL
          )
        LIMIT 1
      `,
      [authenticatorId, userId]
    )
    return result.rowCount === 1
  }

  static async listAuthenticatorsForUser(userId: string): Promise<Array<{
    authenticatorId: string
    label: string
    linkedAt: Date
    credentialCount: number
    createdAt: Date
  }>> {
    assertUserId(userId, 'userId')
    const result = await pool.query(
      `
        SELECT a.id AS authenticator_id, a.label, a.created_at,
               l.linked_at, COUNT(c.id)::int AS credential_count
        FROM public.qr_login_account_links l
        JOIN public.qr_login_authenticators a ON a.id = l.authenticator_id
        JOIN public.qr_login_credentials c
          ON c.authenticator_id = a.id AND c.revoked_at IS NULL
        WHERE l.user_id = $1 AND l.revoked_at IS NULL AND a.revoked_at IS NULL
        GROUP BY a.id, a.label, a.created_at, l.linked_at
        ORDER BY l.linked_at DESC
      `,
      [userId]
    )
    return result.rows.map((row) => ({
      authenticatorId: row.authenticator_id as string,
      label: row.label as string,
      createdAt: row.created_at as Date,
      linkedAt: row.linked_at as Date,
      credentialCount: Number(row.credential_count),
    }))
  }

  static async revokeAccountLink(authenticatorId: string, userId: string): Promise<boolean> {
    assertUserId(userId, 'userId')
    const result = await pool.query(
      `UPDATE public.qr_login_account_links SET revoked_at = NOW()
       WHERE authenticator_id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [authenticatorId, userId]
    )
    return result.rowCount === 1
  }

  /** Only the original creator may revoke the shared authenticator itself. */
  static async revokeAuthenticator(authenticatorId: string, creatorUserId: string): Promise<boolean> {
    assertUserId(creatorUserId, 'creatorUserId')
    return inTransaction(async (client) => {
      const result = await client.query(
        `UPDATE public.qr_login_authenticators SET revoked_at = NOW()
         WHERE id = $1 AND created_by_user_id = $2 AND revoked_at IS NULL
         RETURNING id`,
        [authenticatorId, creatorUserId]
      )
      if (!result.rows[0]) return false
      await client.query(
        `UPDATE public.qr_login_credentials SET revoked_at = NOW()
         WHERE authenticator_id = $1 AND revoked_at IS NULL`,
        [authenticatorId]
      )
      await client.query(
        `UPDATE public.qr_login_account_links SET revoked_at = NOW()
         WHERE authenticator_id = $1 AND revoked_at IS NULL`,
        [authenticatorId]
      )
      return true
    })
  }

  /** Revoke one device credential; revoke the identity if it has no credentials left. */
  static async revokeCredential(authenticatorId: string, credentialId: string): Promise<boolean> {
    return inTransaction(async (client) => {
      const result = await client.query(
        `UPDATE public.qr_login_credentials SET revoked_at = NOW()
         WHERE authenticator_id = $1 AND credential_id = $2 AND revoked_at IS NULL
         RETURNING id`,
        [authenticatorId, credentialId]
      )
      if (!result.rows[0]) return false

      const remaining = await client.query(
        `SELECT 1 FROM public.qr_login_credentials
         WHERE authenticator_id = $1 AND revoked_at IS NULL LIMIT 1`,
        [authenticatorId]
      )
      if (!remaining.rows[0]) {
        await client.query(
          `UPDATE public.qr_login_authenticators SET revoked_at = NOW()
           WHERE id = $1 AND revoked_at IS NULL`,
          [authenticatorId]
        )
        await client.query(
          `UPDATE public.qr_login_account_links SET revoked_at = NOW()
           WHERE authenticator_id = $1 AND revoked_at IS NULL`,
          [authenticatorId]
        )
      }
      return true
    })
  }

  static async findActiveCredentialByCredentialId(
    credentialId: string
  ): Promise<QrLoginCredentialWithAuthenticator | null> {
    const result = await pool.query<CredentialDbRow>(
      `
        SELECT c.id, c.authenticator_id, c.credential_id, c.public_key,
               c.counter, c.transports, c.credential_device_type,
               c.credential_backed_up, c.created_at, c.last_used_at, c.revoked_at,
               a.webauthn_user_handle, a.label AS authenticator_label
        FROM public.qr_login_credentials c
        JOIN public.qr_login_authenticators a ON a.id = c.authenticator_id
        WHERE c.credential_id = $1 AND c.revoked_at IS NULL AND a.revoked_at IS NULL
        LIMIT 1
      `,
      [credentialId]
    )
    const row = result.rows[0]
    if (!row?.webauthn_user_handle) return null
    return {
      ...mapCredential(row),
      webauthnUserHandle: Buffer.from(row.webauthn_user_handle),
      authenticatorLabel: row.authenticator_label ?? 'Signal-X Mobile',
    }
  }

  /** Called only after verifyAuthenticationResponse returns verified=true. */
  static async updateCredentialAfterAuthentication(credentialId: string, newCounter: number): Promise<void> {
    if (!Number.isSafeInteger(newCounter) || newCounter < 0) {
      throw new Error('Invalid WebAuthn authentication counter')
    }
    await inTransaction(async (client) => {
      const current = await client.query(
        `
          SELECT c.counter, c.authenticator_id
          FROM public.qr_login_credentials c
          JOIN public.qr_login_authenticators a ON a.id = c.authenticator_id
          WHERE c.credential_id = $1 AND c.revoked_at IS NULL AND a.revoked_at IS NULL
          FOR UPDATE OF c
        `,
        [credentialId]
      )
      const row = current.rows[0] as { counter: string | number; authenticator_id: string } | undefined
      if (!row) throw new Error('Credential not found or has been revoked')
      const oldCounter = toSafeCounter(row.counter)
      if (newCounter < oldCounter) throw new Error('WebAuthn counter rollback detected')

      await client.query(
        `UPDATE public.qr_login_credentials
         SET counter = $2, last_used_at = NOW()
         WHERE credential_id = $1 AND revoked_at IS NULL`,
        [credentialId, newCounter]
      )
      await client.query(
        `UPDATE public.qr_login_authenticators SET last_used_at = NOW()
         WHERE id = $1 AND revoked_at IS NULL`,
        [row.authenticator_id]
      )
    })
  }

  /** Create a short-lived login or account-link transaction. */
  static async createTransaction(input: CreateTransactionInput): Promise<QrLoginTransaction> {
    assertTokenHash(input.mobileTokenHash, 'mobileTokenHash')
    assertTokenHash(input.desktopTokenHash, 'desktopTokenHash')
    assertTokenHash(input.pairingCodeMac, 'pairingCodeMac')
    if (!/^[0-9a-f-]{36}$/i.test(input.id)) throw new Error('A valid UUID transaction ID is required')

    const purpose = input.purpose ?? 'login'
    if (purpose !== 'login' && purpose !== 'link') throw new Error('Invalid QR transaction purpose')
    if (purpose === 'link') {
      if (!input.requestedUserId) throw new Error('requestedUserId is required for account linking')
      assertUserId(input.requestedUserId, 'requestedUserId')
      if (input.requestedUserId === 'user_guest') throw new Error('Guest accounts cannot be linked to QR Login')
    } else if (input.requestedUserId) {
      throw new Error('requestedUserId is only valid for link transactions')
    }

    const expiresAtMs = input.expiresAt.getTime()
    const now = Date.now()
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now || expiresAtMs > now + MAX_TRANSACTION_TTL_MS) {
      throw new Error('QR transaction expiry must be within three minutes')
    }

    const result = await pool.query<TransactionDbRow>(
      `
        INSERT INTO public.qr_login_transactions (
          id, purpose, requested_user_id, mobile_token_hash,
          desktop_token_hash, pairing_code_mac, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, purpose, status, requested_user_id, challenge,
                  challenge_expires_at, authenticator_id, selected_user_id,
                  attempts, expires_at, created_at, scanned_at,
                  verified_at, completed_at, cancelled_at
      `,
      [input.id, purpose, input.requestedUserId ?? null, input.mobileTokenHash,
        input.desktopTokenHash, input.pairingCodeMac, input.expiresAt]
    )
    return mapTransaction(result.rows[0])
  }

  static async findTransactionByDesktopTokenHash(desktopTokenHash: string): Promise<QrLoginTransaction | null> {
    assertTokenHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query<TransactionDbRow>(
      `
        SELECT id, purpose, status, requested_user_id, challenge,
               challenge_expires_at, authenticator_id, selected_user_id,
               attempts, expires_at, created_at, scanned_at,
               verified_at, completed_at, cancelled_at
        FROM public.qr_login_transactions
        WHERE desktop_token_hash = $1 LIMIT 1
      `,
      [desktopTokenHash]
    )
    return result.rows[0] ? mapTransaction(result.rows[0]) : null
  }

  static async findTransactionByMobileTokenHash(mobileTokenHash: string): Promise<QrLoginTransaction | null> {
    assertTokenHash(mobileTokenHash, 'mobileTokenHash')
    const result = await pool.query<TransactionDbRow>(
      `
        SELECT id, purpose, status, requested_user_id, challenge,
               challenge_expires_at, authenticator_id, selected_user_id,
               attempts, expires_at, created_at, scanned_at,
               verified_at, completed_at, cancelled_at, pairing_code_mac
        FROM public.qr_login_transactions
        WHERE mobile_token_hash = $1 LIMIT 1
      `,
      [mobileTokenHash]
    )
    return result.rows[0] ? mapTransaction(result.rows[0]) : null
  }

  /** Issue a challenge once; repeated requests should reuse the stored challenge. */
  static async setMobileChallenge(
    transactionId: string,
    mobileTokenHash: string,
    challenge: string,
    challengeExpiresAt: Date
  ): Promise<boolean> {
    assertTokenHash(mobileTokenHash, 'mobileTokenHash')
    if (!challenge || challenge.length > 512) throw new Error('Invalid WebAuthn challenge')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions
        SET challenge = $3, challenge_expires_at = $4,
            scanned_at = COALESCE(scanned_at, NOW())
        WHERE id = $1 AND mobile_token_hash = $2
          AND status = 'pending' AND expires_at > NOW()
          AND challenge IS NULL AND $4 > NOW() AND $4 <= expires_at
        RETURNING id
      `,
      [transactionId, mobileTokenHash, challenge, challengeExpiresAt]
    )
    return result.rowCount === 1
  }

  static async incrementMobileAttempt(transactionId: string, mobileTokenHash: string): Promise<number | null> {
    assertTokenHash(mobileTokenHash, 'mobileTokenHash')
    const result = await pool.query<{ attempts: number }>(
      `
        UPDATE public.qr_login_transactions SET attempts = attempts + 1
        WHERE id = $1 AND mobile_token_hash = $2
          AND status = 'pending' AND expires_at > NOW() AND attempts < 10
        RETURNING attempts
      `,
      [transactionId, mobileTokenHash]
    )
    return result.rows[0]?.attempts ?? null
  }

  /** Mark mobile passkey verification successful for the exact stored credential. */
  static async markMobileVerified(input: {
    transactionId: string
    mobileTokenHash: string
    authenticatorId: string
    credentialId: string
  }): Promise<boolean> {
    assertTokenHash(input.mobileTokenHash, 'mobileTokenHash')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions t
        SET status = 'mobile_verified', authenticator_id = $3, verified_at = NOW()
        WHERE t.id = $1 AND t.mobile_token_hash = $2
          AND t.status = 'pending' AND t.expires_at > NOW()
          AND t.challenge IS NOT NULL AND t.challenge_expires_at > NOW()
          AND EXISTS (
            SELECT 1
            FROM public.qr_login_credentials c
            JOIN public.qr_login_authenticators a ON a.id = c.authenticator_id
            WHERE c.authenticator_id = $3 AND c.credential_id = $4
              AND c.revoked_at IS NULL AND a.revoked_at IS NULL
          )
          AND EXISTS (
            SELECT 1 FROM public.qr_login_account_links l
            WHERE l.authenticator_id = $3 AND l.revoked_at IS NULL
          )
        RETURNING t.id
      `,
      [input.transactionId, input.mobileTokenHash, input.authenticatorId, input.credentialId]
    )
    return result.rowCount === 1
  }

  /** Atomic account selection for a normal login transaction. */
  static async claimAccountSelection(input: {
    transactionId: string
    desktopTokenHash: string
    userId: string
  }): Promise<boolean> {
    assertTokenHash(input.desktopTokenHash, 'desktopTokenHash')
    assertUserId(input.userId, 'userId')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions t
        SET status = 'completing', selected_user_id = $3
        WHERE t.id = $1 AND t.desktop_token_hash = $2
          AND t.purpose = 'login' AND t.status = 'mobile_verified'
          AND t.expires_at > NOW() AND t.authenticator_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.qr_login_account_links l
            JOIN public.qr_login_authenticators a ON a.id = l.authenticator_id
            WHERE l.authenticator_id = t.authenticator_id
              AND l.user_id = $3 AND l.revoked_at IS NULL AND a.revoked_at IS NULL
          )
          AND EXISTS (
            SELECT 1 FROM public.qr_login_credentials c
            WHERE c.authenticator_id = t.authenticator_id AND c.revoked_at IS NULL
          )
        RETURNING t.id
      `,
      [input.transactionId, input.desktopTokenHash, input.userId]
    )
    return result.rowCount === 1
  }

  /** Mark a claimed login completed after session creation succeeds. */
  static async completeTransaction(transactionId: string, desktopTokenHash: string): Promise<boolean> {
    assertTokenHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions
        SET status = 'completed', completed_at = NOW()
        WHERE id = $1 AND desktop_token_hash = $2
          AND purpose = 'login' AND status = 'completing'
        RETURNING id
      `,
      [transactionId, desktopTokenHash]
    )
    return result.rowCount === 1
  }

  /** Return a failed session-creation attempt to the selectable state. */
  static async releaseCompletionClaim(transactionId: string, desktopTokenHash: string): Promise<boolean> {
    assertTokenHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions
        SET status = 'mobile_verified', selected_user_id = NULL
        WHERE id = $1 AND desktop_token_hash = $2
          AND purpose = 'login' AND status = 'completing'
          AND expires_at > NOW()
        RETURNING id
      `,
      [transactionId, desktopTokenHash]
    )
    return result.rowCount === 1
  }

  /**
   * Completes account linking atomically after mobile proof.
   * requested_user_id must have been set from the authenticated desktop session
   * when the link transaction was created, never from an unauthenticated body.
   */
  static async completeAccountLinkTransaction(
    transactionId: string,
    desktopTokenHash: string
  ): Promise<boolean> {
    assertTokenHash(desktopTokenHash, 'desktopTokenHash')
    return inTransaction(async (client) => {
      const txResult = await client.query(
        `
          SELECT id, authenticator_id, requested_user_id
          FROM public.qr_login_transactions
          WHERE id = $1 AND desktop_token_hash = $2
            AND purpose = 'link' AND status = 'mobile_verified'
            AND expires_at > NOW()
          FOR UPDATE
        `,
        [transactionId, desktopTokenHash]
      )
      const tx = txResult.rows[0] as {
        id: string
        authenticator_id: string | null
        requested_user_id: string | null
      } | undefined
      if (!tx?.authenticator_id || !tx.requested_user_id) return false

      const auth = await client.query(
        `
          SELECT id FROM public.qr_login_authenticators
          WHERE id = $1 AND revoked_at IS NULL
          AND EXISTS (
            SELECT 1 FROM public.qr_login_credentials c
            WHERE c.authenticator_id = $1 AND c.revoked_at IS NULL
          )
          FOR UPDATE
        `,
        [tx.authenticator_id]
      )
      if (!auth.rows[0]) return false

      const linkResult = await client.query(
        `
          INSERT INTO public.qr_login_account_links (
            authenticator_id, user_id, linked_by_user_id
          )
          SELECT $1, u.id, u.id
          FROM public.users u
          WHERE u.id = $2 AND u.id <> 'user_guest'
          ON CONFLICT (authenticator_id, user_id)
          WHERE revoked_at IS NULL
          DO UPDATE SET linked_by_user_id = EXCLUDED.linked_by_user_id,
                        linked_at = NOW()
          RETURNING id
        `,
        [tx.authenticator_id, tx.requested_user_id]
      )
      if (!linkResult.rows[0]) return false

      await client.query(
        `UPDATE public.qr_login_transactions
         SET status = 'completed', completed_at = NOW()
         WHERE id = $1 AND status = 'mobile_verified'`,
        [transactionId]
      )
      return true
    })
  }

  static async cancelTransaction(transactionId: string, desktopTokenHash: string): Promise<boolean> {
    assertTokenHash(desktopTokenHash, 'desktopTokenHash')
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions
        SET status = 'cancelled', cancelled_at = NOW()
        WHERE id = $1 AND desktop_token_hash = $2
          AND status IN ('pending', 'mobile_verified') AND expires_at > NOW()
        RETURNING id
      `,
      [transactionId, desktopTokenHash]
    )
    return result.rowCount === 1
  }

  static async expireTransactions(): Promise<number> {
    const result = await pool.query(
      `
        UPDATE public.qr_login_transactions
        SET status = 'expired'
        WHERE status IN ('pending', 'mobile_verified', 'completing') AND expires_at <= NOW()
        RETURNING id
      `
    )
    return result.rowCount ?? 0
  }
}
