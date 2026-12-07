/**
 * Database baseline (#14, ADR-0002).
 *
 * - `pms_app` is the group role the API works as. Its login user is created
 *   by `npm run db:app-role`, outside migrations, because it carries a password.
 * - Nobody else may connect or create objects: PostgreSQL's PUBLIC defaults are revoked.
 * - Tables and sequences the owner creates from now on are readable and
 *   writable by `pms_app` by default. Append-only tables (ledger, audit,
 *   posted documents) revoke UPDATE and DELETE in their own migration.
 * - Sessions run in UTC; business dates are computed for the branch's time
 *   zone in code (ADR-0008).
 */
exports.up = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pms_app') THEN
        CREATE ROLE pms_app NOLOGIN;
      END IF;
      EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
      EXECUTE format('GRANT CONNECT ON DATABASE %I TO pms_app', current_database());
      EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
    END
    $$;

    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO pms_app;

    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pms_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO pms_app;
  `);
};

// Migrations are forward-only (Phase 1 NFR-10).
exports.down = false;
