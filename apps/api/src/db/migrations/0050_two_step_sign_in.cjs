/**
 * Two-step sign-in (#170, revised review CA-08, S-06): a code from an authenticator app (TOTP, RFC 6238) after the
 * password, for users whose roles grant administration, price or controlled-medicine permissions, and for anyone
 * who turns it on.
 *
 * - `user_two_step`: the user's authenticator secret, encrypted by the API with MFA_KEY (never in the database or its
 *   dumps in the clear), and the last 30-second step accepted, so a code is used once. A secret being set up waits
 *   in `pending_secret` until a code from the new app confirms it; the current one stays valid until then.
 * - `user_recovery_code`: one-time recovery codes, as SHA-256 of 80 random bits, used at most once.
 * - `session.sign_in`: how the session was opened. A PIN switch opens counter work only: administration needs a
 *   sign-in with the password (owner's decision of 2026-12-26).
 * - `session.second_factor`: `code` until the code is entered, `setup` until the authenticator is set up; null once
 *   the session is fully open. Such a session reaches nothing but the two-step routes.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE user_two_step (
      user_id uuid PRIMARY KEY REFERENCES app_user (id),
      secret bytea,
      pending_secret bytea,
      last_step bigint NOT NULL DEFAULT 0 CHECK (last_step >= 0),
      confirmed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT user_two_step_confirmed CHECK ((secret IS NULL) = (confirmed_at IS NULL)),
      CONSTRAINT user_two_step_something CHECK (secret IS NOT NULL OR pending_secret IS NOT NULL)
    );
    COMMENT ON TABLE user_two_step IS 'Two-step sign-in (#170): the authenticator secret, AES-256-GCM with MFA_KEY.';

    CREATE TABLE user_recovery_code (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      user_id uuid NOT NULL REFERENCES app_user (id),
      code_hash bytea NOT NULL CHECK (length(code_hash) = 32),
      used_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (user_id, code_hash)
    );

    ALTER TABLE session
      ADD COLUMN sign_in text NOT NULL DEFAULT 'password' CHECK (sign_in IN ('password', 'pin')),
      ADD COLUMN second_factor text CHECK (second_factor IN ('code', 'setup'));
    COMMENT ON COLUMN session.sign_in IS 'How the session was opened (#170): a PIN session cannot administer.';
    COMMENT ON COLUMN session.second_factor IS 'Two-step sign-in still to do (#170): code or setup; null when open.';

    ALTER TABLE session DROP CONSTRAINT session_ended_reason_check;
    ALTER TABLE session ADD CONSTRAINT session_ended_reason_check CHECK (ended_reason IN
      ('logout', 'switched', 'expired', 'password_changed', 'deactivated', 'access_changed', 'two_step_changed'));
  `);
};

exports.down = false;
