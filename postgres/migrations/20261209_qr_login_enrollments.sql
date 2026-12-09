-- ============================================================
-- SIGNAL-X QR AUTHENTICATOR ENROLLMENT
-- PostgreSQL 16; idempotent for the current Docker SQL runner.
-- Prerequisites:
--   public.users(id VARCHAR(50))
--   public.qr_login_authenticators(id UUID)
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.qr_login_enrollments (
    id UUID PRIMARY KEY,
    authenticator_id UUID NOT NULL,
    user_id VARCHAR(50) NOT NULL,

    -- SHA-256 hex digests of 256-bit, one-time tokens.
    mobile_token_hash VARCHAR(64) NOT NULL UNIQUE,
    desktop_token_hash VARCHAR(64) NOT NULL UNIQUE,

    -- HMAC-SHA256 of the six-digit visual pairing code.
    pairing_code_mac VARCHAR(64) NOT NULL,

    -- WebAuthn challenge is server-side state and is single-enrollment scoped.
    challenge TEXT,
    challenge_expires_at TIMESTAMPTZ,

    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    verification_attempts INTEGER NOT NULL DEFAULT 0,

    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,

    CONSTRAINT fk_qr_enrollment_authenticator
      FOREIGN KEY (authenticator_id)
      REFERENCES public.qr_login_authenticators(id)
      ON DELETE CASCADE,

    CONSTRAINT fk_qr_enrollment_user
      FOREIGN KEY (user_id)
      REFERENCES public.users(id)
      ON DELETE CASCADE,

    CONSTRAINT chk_qr_enrollment_status
      CHECK (status IN ('pending', 'options_issued', 'completed', 'cancelled', 'expired', 'failed')),

    CONSTRAINT chk_qr_enrollment_attempts
      CHECK (verification_attempts BETWEEN 0 AND 5),

    CONSTRAINT chk_qr_enrollment_expiry
      CHECK (expires_at > created_at),

    CONSTRAINT chk_qr_enrollment_mobile_hash
      CHECK (mobile_token_hash ~ '^[a-f0-9]{64}$'),

    CONSTRAINT chk_qr_enrollment_desktop_hash
      CHECK (desktop_token_hash ~ '^[a-f0-9]{64}$'),

    CONSTRAINT chk_qr_enrollment_pairing_mac
      CHECK (pairing_code_mac ~ '^[a-f0-9]{64}$'),

    CONSTRAINT chk_qr_enrollment_completed_at
      CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_qr_enrollments_expiry
  ON public.qr_login_enrollments(expires_at);

CREATE INDEX IF NOT EXISTS idx_qr_enrollments_user_active
  ON public.qr_login_enrollments(user_id, created_at DESC)
  WHERE status IN ('pending', 'options_issued');

CREATE INDEX IF NOT EXISTS idx_qr_enrollments_authenticator
  ON public.qr_login_enrollments(authenticator_id);

COMMENT ON TABLE public.qr_login_enrollments IS
  'Short-lived, one-time enrollment ceremonies for a QR Login authenticator';

COMMENT ON COLUMN public.qr_login_enrollments.mobile_token_hash IS
  'SHA-256 hash of the mobile enrollment token; raw token is only in the QR fragment';

COMMENT ON COLUMN public.qr_login_enrollments.desktop_token_hash IS
  'SHA-256 hash of the desktop polling token; raw token is held in an HttpOnly cookie';

COMMENT ON COLUMN public.qr_login_enrollments.pairing_code_mac IS
  'HMAC-SHA256 of the visual pairing code shown on desktop and mobile';

COMMIT;
