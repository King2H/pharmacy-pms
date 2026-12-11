/**
 * Cash drawers and shifts (#86, FR-FIN-2, Phase 1 §5.6, ADR-0016).
 *
 * - `cash_drawer`: the branch's tills. Renamed or switched off, never deleted.
 * - `shift`: one user's session on one drawer, opened with a float (`SHF` number). One open shift per drawer and
 *   one per user (partial unique indexes: two openings at once cannot both win). It changes once, from open to
 *   closed, recording the blind count by denomination, the expected cash derived at that moment from the shift's
 *   documents, and the variance (counted − expected). After that it never changes.
 * - `cash_movement`: cash paid into or out of an open shift's drawer, with a reason. Append-only.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE cash_drawer (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 60),
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX cash_drawer_name_key ON cash_drawer (branch_id, lower(name));
    CREATE TRIGGER cash_drawer_updated_at BEFORE UPDATE ON cash_drawer FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION cash_drawer_stays() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.branch_id <> OLD.branch_id THEN
        RAISE EXCEPTION 'A cash drawer stays in its branch' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER cash_drawer_stays BEFORE UPDATE ON cash_drawer FOR EACH ROW EXECUTE FUNCTION cash_drawer_stays();
    REVOKE DELETE ON cash_drawer FROM pms_app;

    CREATE TABLE shift (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      cash_drawer_id uuid NOT NULL REFERENCES cash_drawer (id),
      user_id uuid NOT NULL REFERENCES app_user (id),
      business_date date NOT NULL,
      opening_float numeric(14, 2) NOT NULL CHECK (opening_float >= 0),
      opened_at timestamptz NOT NULL DEFAULT now(),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      closed_at timestamptz,
      closed_by uuid REFERENCES app_user (id),
      denominations jsonb,
      counted_cash numeric(14, 2) CHECK (counted_cash >= 0),
      expected_cash numeric(14, 2),
      variance numeric(14, 2),
      variance_note text CHECK (btrim(variance_note) <> '' AND length(variance_note) <= 500),
      CONSTRAINT shift_closed_complete CHECK (
        (status = 'open' AND closed_at IS NULL AND closed_by IS NULL AND denominations IS NULL
          AND counted_cash IS NULL AND expected_cash IS NULL AND variance IS NULL AND variance_note IS NULL)
        OR (status = 'closed' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND denominations IS NOT NULL
          AND counted_cash IS NOT NULL AND expected_cash IS NOT NULL AND variance = counted_cash - expected_cash)
      )
    );
    COMMENT ON COLUMN shift.expected_cash IS
      'Float + cash sales − cash refunds + pay-ins − pay-outs, derived from the shift''s documents at the close.';
    CREATE UNIQUE INDEX shift_one_open_per_drawer ON shift (cash_drawer_id) WHERE status = 'open';
    CREATE UNIQUE INDEX shift_one_open_per_user ON shift (user_id) WHERE status = 'open';
    CREATE INDEX shift_branch_idx ON shift (branch_id, business_date DESC, opened_at DESC);
    CREATE FUNCTION shift_closes_once() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'open' OR NEW.status <> 'closed'
        OR (NEW.number, NEW.branch_id, NEW.cash_drawer_id, NEW.user_id, NEW.business_date, NEW.opening_float,
            NEW.opened_at)
          IS DISTINCT FROM (OLD.number, OLD.branch_id, OLD.cash_drawer_id, OLD.user_id, OLD.business_date,
            OLD.opening_float, OLD.opened_at) THEN
        RAISE EXCEPTION 'A shift changes only once, from open to closed' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER shift_closes_once BEFORE UPDATE ON shift FOR EACH ROW EXECUTE FUNCTION shift_closes_once();
    REVOKE DELETE ON shift FROM pms_app;

    CREATE TABLE cash_movement (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      shift_id uuid NOT NULL REFERENCES shift (id),
      kind text NOT NULL CHECK (kind IN ('pay_in', 'pay_out')),
      amount numeric(14, 2) NOT NULL CHECK (amount > 0),
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 200),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX cash_movement_shift_idx ON cash_movement (shift_id, created_at);
    CREATE FUNCTION cash_movement_open_shift() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM shift WHERE id = NEW.shift_id AND status = 'open') THEN
        RAISE EXCEPTION 'Cash moves only in an open shift' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER cash_movement_open_shift BEFORE INSERT ON cash_movement
      FOR EACH ROW EXECUTE FUNCTION cash_movement_open_shift();
    CREATE TRIGGER cash_movement_never_changed BEFORE UPDATE OR DELETE ON cash_movement
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON cash_movement FROM pms_app;
  `);
};

exports.down = false;
