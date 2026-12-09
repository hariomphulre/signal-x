
-- ============================================================
-- SIGNAL-X: QR LOGIN AUTHENTICATION
-- PostgreSQL 16
-- Migration: 20261209_create_qr_login.sql
--
-- Existing users table:
-- public.users(id VARCHAR(50))
--
-- Does not modify existing users, passkeys or sessions.
-- ============================================================

BEGIN;

-- ============================================================
-- 1. QR LOGIN AUTHENTICATORS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.qr_login_authenticators (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Random opaque WebAuthn user handle.
    webauthn_user_handle BYTEA NOT NULL UNIQUE,

    label VARCHAR(100) NOT NULL DEFAULT 'Signal-X Mobile',

    created_by_user_id VARCHAR(50) NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    last_used_at TIMESTAMPTZ,

    revoked_at TIMESTAMPTZ,

    CONSTRAINT fk_qr_authenticator_creator
        FOREIGN KEY (created_by_user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    CONSTRAINT chk_qr_webauthn_handle_length
        CHECK (
            octet_length(webauthn_user_handle) BETWEEN 16 AND 64
        ),

    CONSTRAINT chk_qr_authenticator_label
        CHECK (
            length(trim(label)) BETWEEN 1 AND 100
        )
);

CREATE INDEX IF NOT EXISTS idx_qr_authenticators_creator
    ON public.qr_login_authenticators(created_by_user_id);

CREATE INDEX IF NOT EXISTS idx_qr_authenticators_active
    ON public.qr_login_authenticators(id)
    WHERE revoked_at IS NULL;


-- ============================================================
-- 2. QR LOGIN CREDENTIALS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.qr_login_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    authenticator_id UUID NOT NULL,

    -- SimpleWebAuthn credential ID, Base64URL encoded.
    credential_id TEXT NOT NULL UNIQUE,

    -- WebAuthn public key.
    public_key BYTEA NOT NULL,

    counter BIGINT NOT NULL DEFAULT 0,

    transports TEXT[] NOT NULL DEFAULT '{}',

    credential_device_type VARCHAR(30),

    credential_backed_up BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    last_used_at TIMESTAMPTZ,

    revoked_at TIMESTAMPTZ,

    CONSTRAINT fk_qr_credential_authenticator
        FOREIGN KEY (authenticator_id)
        REFERENCES public.qr_login_authenticators(id)
        ON DELETE CASCADE,

    CONSTRAINT chk_qr_credential_id
        CHECK (
            length(credential_id) BETWEEN 1 AND 2048
        ),

    CONSTRAINT chk_qr_public_key
        CHECK (
            octet_length(public_key) > 0
        ),

    CONSTRAINT chk_qr_counter
        CHECK (counter >= 0),

    CONSTRAINT chk_qr_device_type
        CHECK (
            credential_device_type IS NULL
            OR credential_device_type IN (
                'singleDevice',
                'multiDevice'
            )
        )
);

CREATE INDEX IF NOT EXISTS idx_qr_credentials_authenticator
    ON public.qr_login_credentials(authenticator_id);

CREATE INDEX IF NOT EXISTS idx_qr_credentials_active
    ON public.qr_login_credentials(credential_id)
    WHERE revoked_at IS NULL;


-- ============================================================
-- 3. QR LOGIN ACCOUNT LINKS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.qr_login_account_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    authenticator_id UUID NOT NULL,

    -- Existing Signal-X user ID: VARCHAR(50).
    user_id VARCHAR(50) NOT NULL,

    -- Account that independently authorized the linking.
    linked_by_user_id VARCHAR(50) NOT NULL,

    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    revoked_at TIMESTAMPTZ,

    CONSTRAINT fk_qr_link_authenticator
        FOREIGN KEY (authenticator_id)
        REFERENCES public.qr_login_authenticators(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_qr_link_user
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_qr_link_authorized_by
        FOREIGN KEY (linked_by_user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE
);

-- One active link for each authenticator/account combination.
CREATE UNIQUE INDEX IF NOT EXISTS uq_qr_active_account_link
    ON public.qr_login_account_links(authenticator_id, user_id)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_qr_links_authenticator
    ON public.qr_login_account_links(authenticator_id)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_qr_links_user
    ON public.qr_login_account_links(user_id)
    WHERE revoked_at IS NULL;


-- ============================================================
-- 4. QR LOGIN TRANSACTIONS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.qr_login_transactions (
    id UUID PRIMARY KEY,

    -- SHA-256 hash of the random mobile token.
    mobile_token_hash VARCHAR(64) NOT NULL,

    -- SHA-256 hash of the separate desktop token.
    desktop_token_hash VARCHAR(64) NOT NULL,

    -- HMAC-SHA256 of the temporary pairing code.
    pairing_code_mac VARCHAR(64) NOT NULL,

    -- Temporary WebAuthn challenge.
    challenge TEXT,

    challenge_expires_at TIMESTAMPTZ,

    -- Set after successful mobile authentication.
    authenticator_id UUID,

    -- Set when the desktop user selects an account.
    selected_user_id VARCHAR(50),

    status VARCHAR(30) NOT NULL DEFAULT 'pending',

    attempts INTEGER NOT NULL DEFAULT 0,

    expires_at TIMESTAMPTZ NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    scanned_at TIMESTAMPTZ,

    verified_at TIMESTAMPTZ,

    completed_at TIMESTAMPTZ,

    cancelled_at TIMESTAMPTZ,

    CONSTRAINT fk_qr_transaction_authenticator
        FOREIGN KEY (authenticator_id)
        REFERENCES public.qr_login_authenticators(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_qr_transaction_selected_user
        FOREIGN KEY (selected_user_id)
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_qr_transaction_status
        CHECK (
            status IN (
                'pending',
                'mobile_verified',
                'completing',
                'completed',
                'cancelled',
                'failed',
                'expired'
            )
        ),

    CONSTRAINT chk_qr_transaction_attempts
        CHECK (
            attempts BETWEEN 0 AND 10
        ),

    CONSTRAINT chk_qr_transaction_expiry
        CHECK (
            expires_at > created_at
        ),

    CONSTRAINT chk_qr_mobile_token_hash
        CHECK (
            mobile_token_hash ~ '^[a-f0-9]{64}$'
        ),

    CONSTRAINT chk_qr_desktop_token_hash
        CHECK (
            desktop_token_hash ~ '^[a-f0-9]{64}$'
        ),

    CONSTRAINT chk_qr_pairing_code_mac
        CHECK (
            pairing_code_mac ~ '^[a-f0-9]{64}$'
        ),

    CONSTRAINT chk_qr_verified_authenticator
        CHECK (
            status NOT IN (
                'mobile_verified',
                'completing',
                'completed'
            )
            OR authenticator_id IS NOT NULL
        ),

    CONSTRAINT chk_qr_completing_account
        CHECK (
            status <> 'completing'
            OR selected_user_id IS NOT NULL
        ),

    CONSTRAINT chk_qr_completed_timestamp
        CHECK (
            status <> 'completed'
            OR completed_at IS NOT NULL
        )
);

-- Transaction expiry cleanup.
CREATE INDEX IF NOT EXISTS idx_qr_transactions_expiry
    ON public.qr_login_transactions(expires_at);

-- Active transaction lookups.
CREATE INDEX IF NOT EXISTS idx_qr_transactions_active
    ON public.qr_login_transactions(status, expires_at)
    WHERE status IN (
        'pending',
        'mobile_verified',
        'completing'
    );

-- Prevent duplicate active token hashes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_qr_mobile_token_hash
    ON public.qr_login_transactions(mobile_token_hash);

CREATE UNIQUE INDEX IF NOT EXISTS uq_qr_desktop_token_hash
    ON public.qr_login_transactions(desktop_token_hash);


-- ============================================================
-- 5. DOCUMENTATION
-- ============================================================

COMMENT ON TABLE public.qr_login_authenticators IS
    'Separate Signal-X QR Login authenticator identities';

COMMENT ON TABLE public.qr_login_credentials IS
    'WebAuthn credentials associated with QR Login authenticators';

COMMENT ON TABLE public.qr_login_account_links IS
    'Explicit authorization links between QR authenticators and Signal-X user accounts';

COMMENT ON TABLE public.qr_login_transactions IS
    'Temporary desktop/mobile QR Login authentication transactions';

COMMENT ON COLUMN public.qr_login_authenticators.webauthn_user_handle IS
    'Random opaque WebAuthn user handle stored as BYTEA';

COMMENT ON COLUMN public.qr_login_credentials.public_key IS
    'WebAuthn public key stored as PostgreSQL BYTEA';

COMMENT ON COLUMN public.qr_login_transactions.mobile_token_hash IS
    'SHA-256 hash of the random mobile transaction token';

COMMENT ON COLUMN public.qr_login_transactions.desktop_token_hash IS
    'SHA-256 hash of the random desktop transaction token';

COMMENT ON COLUMN public.qr_login_transactions.pairing_code_mac IS
    'HMAC-SHA256 of the temporary pairing code';

COMMIT;

-- ============================================================
-- END
-- ============================================================
