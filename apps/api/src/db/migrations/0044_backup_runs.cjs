/**
 * Backups (#151, FR-AUD-3, Phase 1 §7.9 L1, revised review CA-01).
 *
 * - `backup_run`: one row per backup the `backup` service attempts: when, why (`scheduled` nightly, `manual` on
 *   demand, `pre_upgrade` before an upgrade), how it ended, the encrypted file it left and its SHA-256, and how the
 *   dump was checked: `readable` (pg_restore read the whole dump back, as it was written) or `restored` (it was also
 *   restored into a scratch database, where the audit chain and the stock ledger were verified; `checks` holds what
 *   they found).
 *   The service writes it as the database owner; the API only reads it (the status banner, CA-02).
 *   A run is never deleted: the history of backups is itself evidence (a rotated-away file keeps its row).
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE backup_run (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      kind text NOT NULL CHECK (kind IN ('scheduled', 'manual', 'pre_upgrade')),
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
      file_name text UNIQUE CHECK (file_name ~ '^pms-[0-9]{8}T[0-9]{6}Z-(scheduled|manual|pre_upgrade)\\.dump\\.gpg$'),
      size_bytes bigint CHECK (size_bytes > 0),
      sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      verification text CHECK (verification IN ('readable', 'restored')),
      checks jsonb,
      error text CHECK (length(error) <= 4000),
      CONSTRAINT backup_run_finished CHECK ((status = 'running') = (finished_at IS NULL)),
      CONSTRAINT backup_run_succeeded CHECK (
        status <> 'succeeded'
        OR (file_name IS NOT NULL AND size_bytes IS NOT NULL AND sha256 IS NOT NULL AND verification IS NOT NULL)
      ),
      CONSTRAINT backup_run_failed CHECK (status <> 'failed' OR error IS NOT NULL)
    );
    CREATE INDEX backup_run_started_idx ON backup_run (started_at DESC);
    COMMENT ON TABLE backup_run IS
      'Every backup attempted by the backup service (#151): written by it as the owner, read by the API.';

    CREATE FUNCTION backup_run_never_deleted() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'A backup run is never deleted' USING ERRCODE = 'check_violation';
    END $$;
    CREATE TRIGGER backup_run_never_deleted BEFORE DELETE ON backup_run
      FOR EACH ROW EXECUTE FUNCTION backup_run_never_deleted();

    -- New tables are writable by pms_app by default (0001); the API only reads this one.
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_run FROM pms_app;
  `);
};

exports.down = false;
