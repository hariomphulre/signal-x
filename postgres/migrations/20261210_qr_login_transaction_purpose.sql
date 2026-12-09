-- ============================================================
-- SIGNAL-X QR LOGIN: support account-linking transactions
-- Safe to execute repeatedly (idempotent).
-- Assumes Phase 1 qr_login_transactions table already exists.
-- ============================================================

BEGIN;

ALTER TABLE public.qr_login_transactions
  ADD COLUMN IF NOT EXISTS purpose VARCHAR(10) NOT NULL DEFAULT 'login';

ALTER TABLE public.qr_login_transactions
  ADD COLUMN IF NOT EXISTS requested_user_id VARCHAR(50);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_qr_transaction_requested_user'
      AND conrelid = 'public.qr_login_transactions'::regclass
  ) THEN
    ALTER TABLE public.qr_login_transactions
      ADD CONSTRAINT fk_qr_transaction_requested_user
      FOREIGN KEY (requested_user_id)
      REFERENCES public.users(id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_qr_transaction_purpose'
      AND conrelid = 'public.qr_login_transactions'::regclass
  ) THEN
    ALTER TABLE public.qr_login_transactions
      ADD CONSTRAINT chk_qr_transaction_purpose
      CHECK (
        (purpose = 'login' AND requested_user_id IS NULL)
        OR
        (purpose = 'link'
          AND requested_user_id IS NOT NULL
          AND requested_user_id <> 'user_guest')
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_qr_transactions_link_user
  ON public.qr_login_transactions(requested_user_id, expires_at)
  WHERE purpose = 'link'
    AND status IN ('pending', 'mobile_verified');

COMMENT ON COLUMN public.qr_login_transactions.purpose IS
  'login: desktop account selection; link: add the authenticated desktop account to a verified QR authenticator';

COMMENT ON COLUMN public.qr_login_transactions.requested_user_id IS
  'For link transactions, the account ID taken from the authenticated desktop session, never from an unauthenticated client value';

COMMIT;
