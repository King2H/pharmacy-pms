/**
 * Audit trail (#20, FR-AUD-1, FR-AUD-2, ADR-0011): append-only, hash-chained events.
 *
 * - `audit_event`: one row per security event or business change, written by the API in the transaction of the
 *   change. `hash = sha256(prev_hash || canonical JSON of the event)`, computed by the API; `npm run audit:verify`
 *   recomputes every hash and link.
 * - `audit_head`: one row, the hash and seq of the last event. A writer locks it first (`audit_chain_head()`), so
 *   concurrent writers take turns and the chain cannot fork; the insert trigger checks the new event links to it,
 *   then moves it. Its hash also shows when events were cut off the end.
 * - Triggers refuse UPDATE, DELETE and TRUNCATE of events for everyone, the owner included (only disabling them,
 *   as the owner, gets round that, and verification then finds the change). The API's role may only read and
 *   insert events and read the head.
 * - No foreign keys: events outlive what they describe and never block the change they record.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE audit_event (
      seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      occurred_at timestamptz NOT NULL,
      user_id uuid,
      branch_id uuid,
      action text NOT NULL CHECK (action ~ '^[a-z_]+(\\.[a-z_]+)+$'),
      entity_type text,
      entity_id text,
      data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
      ip text,
      prev_hash bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
      hash bytea NOT NULL UNIQUE CHECK (octet_length(hash) = 32)
    );
    CREATE INDEX audit_event_occurred_at ON audit_event (occurred_at);
    CREATE INDEX audit_event_user ON audit_event (user_id, seq);
    CREATE INDEX audit_event_entity ON audit_event (entity_type, entity_id, seq);
    CREATE INDEX audit_event_action ON audit_event (action, seq);

    CREATE TABLE audit_head (
      only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
      seq bigint,
      hash bytea NOT NULL CHECK (octet_length(hash) = 32)
    );
    -- The first event links to 32 zero bytes.
    INSERT INTO audit_head (seq, hash) VALUES (NULL, decode(repeat('00', 32), 'hex'));

    -- Locks the head until the caller's transaction ends and answers its hash with the time of the event to
    -- write (milliseconds, so the API can hash exactly what is stored). Owner's rights: the API's role cannot
    -- lock or change the head itself.
    CREATE FUNCTION audit_chain_head() RETURNS TABLE (head_hash bytea, event_time timestamptz)
    LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT h.hash, date_trunc('milliseconds', clock_timestamp()) FROM audit_head h FOR UPDATE
    $$;

    CREATE FUNCTION audit_event_append() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE
      head audit_head%ROWTYPE;
    BEGIN
      SELECT * INTO head FROM audit_head FOR UPDATE;
      IF NEW.prev_hash IS DISTINCT FROM head.hash OR NEW.seq <= coalesce(head.seq, 0) THEN
        RAISE EXCEPTION 'audit_event: the event does not follow the last one (lock the head with audit_chain_head() first)';
      END IF;
      UPDATE audit_head SET seq = NEW.seq, hash = NEW.hash;
      RETURN NEW;
    END $$;
    CREATE TRIGGER audit_event_append BEFORE INSERT ON audit_event
      FOR EACH ROW EXECUTE FUNCTION audit_event_append();

    CREATE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION '% is append-only: % refused', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
    END $$;
    CREATE TRIGGER audit_event_append_only BEFORE UPDATE OR DELETE ON audit_event
      FOR EACH ROW EXECUTE FUNCTION audit_append_only();
    CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON audit_event
      FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();
    CREATE TRIGGER audit_head_kept BEFORE DELETE ON audit_head
      FOR EACH ROW EXECUTE FUNCTION audit_append_only();
    CREATE TRIGGER audit_head_no_truncate BEFORE TRUNCATE ON audit_head
      FOR EACH STATEMENT EXECUTE FUNCTION audit_append_only();

    REVOKE ALL ON audit_event, audit_head FROM pms_app;
    REVOKE ALL ON SEQUENCE audit_event_seq_seq FROM pms_app;
    GRANT SELECT, INSERT ON audit_event TO pms_app;
    GRANT SELECT ON audit_head TO pms_app;
    REVOKE ALL ON FUNCTION audit_chain_head(), audit_event_append(), audit_append_only() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION audit_chain_head() TO pms_app;
  `);
};

exports.down = false;
