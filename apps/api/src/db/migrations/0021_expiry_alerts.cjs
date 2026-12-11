/**
 * Expiry quarantine and alerts (#67, FR-BAT-4, Phase 1 §5.4 and G7).
 *
 * - `expiry_quarantine` is the record of the daily expiry run at a branch: one row per business date, so a run is
 *   never repeated and a missed day is caught up at the next start. When it moved expired stock to Quarantine it has
 *   a number (EXQ) and the movements name it; a run that found nothing has none. The sale-time check never depends
 *   on it: expired stock is unsellable by rule wherever it is.
 * - `alert` is something a branch should act on (expired stock quarantined, lots entering the near-expiry window).
 *   Alerts are never removed; acknowledging one is the only change, and it is kept with who and when.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE expiry_quarantine (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      business_date date NOT NULL,
      number text UNIQUE,
      lots integer NOT NULL CHECK (lots >= 0),
      base_units integer NOT NULL CHECK (base_units >= 0),
      value numeric(18, 4) NOT NULL CHECK (value >= 0),
      ran_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT expiry_quarantine_once_a_day UNIQUE (branch_id, business_date),
      CONSTRAINT expiry_quarantine_number CHECK ((number IS NULL) = (lots = 0))
    );
    COMMENT ON TABLE expiry_quarantine IS 'One daily expiry run per branch and business date; numbered (EXQ) when it moved stock.';
    COMMENT ON COLUMN expiry_quarantine.value IS 'Cost of the stock moved to Quarantine.';
    CREATE TRIGGER expiry_quarantine_never_changes BEFORE UPDATE OR DELETE ON expiry_quarantine
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON expiry_quarantine FROM pms_app;

    CREATE TABLE alert (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      kind text NOT NULL CHECK (kind IN ('expired_quarantined', 'near_expiry')),
      severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
      business_date date NOT NULL,
      data jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(data) = 'object'),
      created_at timestamptz NOT NULL DEFAULT now(),
      acknowledged_by uuid REFERENCES app_user (id),
      acknowledged_at timestamptz,
      CONSTRAINT alert_once_a_day UNIQUE (branch_id, kind, business_date),
      CONSTRAINT alert_acknowledged CHECK (acknowledged_by IS NULL OR acknowledged_at IS NOT NULL)
    );
    CREATE INDEX alert_open_idx ON alert (branch_id, created_at DESC) WHERE acknowledged_at IS NULL;

    -- An alert says what happened; only its acknowledgement is ever filled in, once.
    CREATE FUNCTION alert_only_acknowledged() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.id, NEW.branch_id, NEW.kind, NEW.severity, NEW.business_date, NEW.data, NEW.created_at)
           IS DISTINCT FROM (OLD.id, OLD.branch_id, OLD.kind, OLD.severity, OLD.business_date, OLD.data, OLD.created_at)
         OR OLD.acknowledged_at IS NOT NULL THEN
        RAISE EXCEPTION 'An alert is only acknowledged, once' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER alert_only_acknowledged BEFORE UPDATE ON alert
      FOR EACH ROW EXECUTE FUNCTION alert_only_acknowledged();
    CREATE TRIGGER alert_never_deleted BEFORE DELETE ON alert FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE DELETE ON alert FROM pms_app;
  `);
};

exports.down = false;
