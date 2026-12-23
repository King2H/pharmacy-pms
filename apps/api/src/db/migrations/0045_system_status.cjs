/**
 * What the system status page and its banner read (#155, revised review CA-02), besides `backup_run` (0044).
 *
 * - `daily_job_status`: one row per background job of the API (the expiry quarantine, the low-stock check): when it
 *   last started, succeeded and failed, and the last error. The API writes it as it runs the jobs; until now a
 *   failure was only logged.
 * - `backup_service_status`: one row, written by the backup service as the database owner every minute it runs:
 *   that it is alive, and the free and total space on the backup folder's disk and on the database's disk, which
 *   only it can see. The API only reads it.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE daily_job_status (
      name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9-]{1,40}$'),
      last_started_at timestamptz NOT NULL,
      last_succeeded_at timestamptz,
      last_failed_at timestamptz,
      last_error text CHECK (length(last_error) <= 4000),
      CONSTRAINT daily_job_status_error CHECK ((last_failed_at IS NULL) = (last_error IS NULL))
    );
    COMMENT ON TABLE daily_job_status IS 'The API''s background jobs: when each last ran, succeeded and failed (#155).';
    REVOKE DELETE, TRUNCATE ON daily_job_status FROM pms_app;

    CREATE TABLE backup_service_status (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      checked_at timestamptz NOT NULL,
      backup_free_bytes bigint NOT NULL CHECK (backup_free_bytes >= 0),
      backup_total_bytes bigint NOT NULL CHECK (backup_total_bytes > 0),
      database_free_bytes bigint CHECK (database_free_bytes >= 0),
      database_total_bytes bigint CHECK (database_total_bytes > 0),
      CONSTRAINT backup_service_status_database CHECK ((database_free_bytes IS NULL) = (database_total_bytes IS NULL))
    );
    COMMENT ON TABLE backup_service_status IS
      'The backup service''s heartbeat and the disk space it sees (#155): written by it as the owner, read by the API.';
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_service_status FROM pms_app;
  `);
};

exports.down = false;
