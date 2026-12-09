/**
 * Users and sessions (#18, Phase 1 §7.6).
 *
 * - One person, one account. Passwords and PINs are stored only as Argon2id hashes (PHC strings).
 * - A user works in the branches listed in `user_branch`; a session belongs to one of them.
 * - Sessions are server-side. The cookie carries a random token; only its SHA-256 is stored, so a copy of
 *   the database does not let anyone sign in.
 * - Users and sessions are never deleted: users are deactivated, sessions are ended with a reason.
 * - `setting.updated_by` records who changed a setting. Roles and permissions arrive with #19.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE app_user (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
      full_name text NOT NULL CHECK (btrim(full_name) <> ''),
      password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
      pin_hash text CHECK (pin_hash LIKE '$argon2id$%'),
      must_change_password boolean NOT NULL DEFAULT true,
      password_changed_at timestamptz NOT NULL DEFAULT now(),
      language text NOT NULL DEFAULT 'am' CHECK (language IN ('am', 'en')),
      calendar text NOT NULL DEFAULT 'ethiopian' CHECK (calendar IN ('ethiopian', 'gregorian')),
      qualification text NOT NULL DEFAULT 'none' CHECK (qualification IN ('pharmacist', 'druggist', 'none')),
      professional_licence_no text CHECK (btrim(professional_licence_no) <> ''),
      is_active boolean NOT NULL DEFAULT true,
      -- Failed password or PIN entries since the last success; at the limit the account locks for a while.
      failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
      locked_until timestamptz,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT app_user_qualified_has_licence
        CHECK (qualification = 'none' OR professional_licence_no IS NOT NULL)
    );
    CREATE TRIGGER app_user_updated_at BEFORE UPDATE ON app_user
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    CREATE TABLE user_branch (
      user_id uuid NOT NULL REFERENCES app_user (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, branch_id)
    );

    CREATE TABLE session (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      token_hash bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
      csrf_token text NOT NULL,
      user_id uuid NOT NULL REFERENCES app_user (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      -- The absolute end, however active the session is.
      expires_at timestamptz NOT NULL,
      ended_at timestamptz,
      ended_reason text CHECK (ended_reason IN ('logout', 'switched', 'expired', 'password_changed', 'deactivated')),
      ip text,
      user_agent text,
      CONSTRAINT session_ended_with_reason CHECK ((ended_at IS NULL) = (ended_reason IS NULL)),
      CONSTRAINT session_expires_after_start CHECK (expires_at > created_at)
    );
    CREATE INDEX session_open_by_user ON session (user_id) WHERE ended_at IS NULL;

    ALTER TABLE setting ADD COLUMN updated_by uuid REFERENCES app_user (id);

    REVOKE DELETE ON app_user, session FROM pms_app;
  `);
};

exports.down = false;
