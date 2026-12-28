/**
 * Base backups for point-in-time restore (#188, CA-11, Phase 1 §7.9 layer L2).
 *
 * - `base_backup_run`: one row per base backup the `backup` service attempts (pg_basebackup, encrypted to the owner's
 *   public key, once a week). A point-in-time restore starts from one and replays the WAL that PostgreSQL archives
 *   continuously (deploy/postgres/archive-wal.sh). It records the cluster it belongs to (`system_identifier`) and the
 *   first WAL segment a restore from it needs (`start_wal`), which pruning the archived WAL keeps.
 *   The service writes it as the database owner; the API only reads it. A run is never deleted, as with backup_run.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE base_backup_run (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
      system_identifier text NOT NULL CHECK (system_identifier ~ '^[0-9]{1,20}$'),
      start_wal text CHECK (start_wal ~ '^[0-9A-F]{24}$'),
      file_name text UNIQUE
        CHECK (file_name ~ '^pms-[0-9]{8}T[0-9]{6}Z-base-[0-9]{1,20}-[0-9A-F]{24}\\.tar\\.gpg$'),
      size_bytes bigint CHECK (size_bytes > 0),
      sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      error text CHECK (length(error) <= 4000),
      CONSTRAINT base_backup_run_finished CHECK ((status = 'running') = (finished_at IS NULL)),
      CONSTRAINT base_backup_run_succeeded CHECK (
        status <> 'succeeded'
        OR (file_name IS NOT NULL AND start_wal IS NOT NULL AND size_bytes IS NOT NULL AND sha256 IS NOT NULL)
      ),
      CONSTRAINT base_backup_run_failed CHECK (status <> 'failed' OR error IS NOT NULL)
    );
    CREATE INDEX base_backup_run_started_idx ON base_backup_run (started_at DESC);
    COMMENT ON TABLE base_backup_run IS
      'Every base backup attempted by the backup service (#188): written by it as the owner, read by the API.';

    CREATE TRIGGER base_backup_run_never_deleted BEFORE DELETE ON base_backup_run
      FOR EACH ROW EXECUTE FUNCTION backup_run_never_deleted();

    -- New tables are writable by pms_app by default (0001); the API only reads this one.
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON base_backup_run FROM pms_app;
  `);
};

exports.down = false;
