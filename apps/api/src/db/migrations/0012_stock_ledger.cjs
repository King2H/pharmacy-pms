/**
 * The stock ledger (#51, ADR-0004, Phase 1 §7.4): batches, lots, movements and balances, and opening stock.
 *
 * - `batch` is what a recall names: product + the manufacturer's batch number + expiry. An expiry given as month
 *   and year is the last day of that month (`expiry_precision = 'month'`). Its identity never changes.
 * - `lot` is one arrival of a batch at a branch at one cost per base unit (a cost layer): receipt, opening stock,
 *   found stock or a customer return. Lots never change.
 * - `stock_movement` is the ledger: append-only, a whole number of base units in or out of a lot at a location,
 *   with the document that caused it. Triggers refuse UPDATE and DELETE for everyone, and the API's role has
 *   neither grant.
 * - `stock_balance` (lot × location) is written only by the trigger on `stock_movement`, in the same statement:
 *   the API's role can only read it, so ledger and balance cannot drift apart. `CHECK (qty_on_hand >= 0)` makes
 *   negative stock impossible; a movement that would go below zero fails as a whole.
 * - `opening_stock` is the document that brings existing stock in at go-live (G31): posted when it is created,
 *   never changed afterwards (a correction is an adjustment).
 */

exports.up = (pgm) => {
  pgm.sql(`
    -- Ledger rows and posted documents are never changed or removed, whoever asks.
    CREATE FUNCTION refuse_ledger_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION '% rows are never changed or deleted; post a correcting document', TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation';
    END $$;

    CREATE TABLE batch (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_id uuid NOT NULL REFERENCES product (id),
      batch_no text NOT NULL CHECK (batch_no ~ '^[A-Z0-9][A-Z0-9/._-]{0,39}$'),
      expiry_date date NOT NULL,
      expiry_precision text NOT NULL DEFAULT 'day' CHECK (expiry_precision IN ('day', 'month')),
      mfg_date date,
      status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'blocked', 'recalled')),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT batch_identity UNIQUE (product_id, batch_no, expiry_date),
      CONSTRAINT batch_month_expiry CHECK (
        expiry_precision = 'day'
        OR expiry_date = (date_trunc('month', expiry_date) + interval '1 month - 1 day')::date
      ),
      CONSTRAINT batch_made_before_expiry CHECK (mfg_date < expiry_date)
    );
    CREATE FUNCTION refuse_batch_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.product_id, NEW.batch_no, NEW.expiry_date, NEW.expiry_precision, NEW.mfg_date)
         IS DISTINCT FROM (OLD.product_id, OLD.batch_no, OLD.expiry_date, OLD.expiry_precision, OLD.mfg_date) THEN
        RAISE EXCEPTION 'A batch''s product, number and dates never change' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER batch_identity_fixed BEFORE UPDATE ON batch
      FOR EACH ROW EXECUTE FUNCTION refuse_batch_identity_change();
    CREATE TRIGGER batch_never_deleted BEFORE DELETE ON batch FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE DELETE ON batch FROM pms_app;

    CREATE TABLE lot (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      batch_id uuid NOT NULL REFERENCES batch (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      source text NOT NULL CHECK (source IN ('receipt', 'opening', 'found', 'return')),
      doc_type text NOT NULL CHECK (doc_type ~ '^[A-Z]{2,4}$'),
      doc_id uuid NOT NULL,
      received_at timestamptz NOT NULL DEFAULT now(),
      created_by uuid REFERENCES app_user (id)
    );
    COMMENT ON COLUMN lot.unit_cost IS 'Cost of one base unit (tablet, bottle…), the cost of goods sold from this lot.';
    CREATE INDEX lot_batch_id_idx ON lot (batch_id);
    CREATE INDEX lot_branch_id_idx ON lot (branch_id);
    CREATE TRIGGER lot_never_changed BEFORE UPDATE OR DELETE ON lot
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON lot FROM pms_app;

    CREATE TABLE stock_balance (
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      qty_on_hand integer NOT NULL CONSTRAINT stock_balance_not_negative CHECK (qty_on_hand >= 0),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (lot_id, location_id)
    );
    CREATE INDEX stock_balance_location_idx ON stock_balance (location_id);
    CREATE INDEX stock_balance_branch_idx ON stock_balance (branch_id);
    REVOKE INSERT, UPDATE, DELETE ON stock_balance FROM pms_app;

    CREATE TABLE stock_movement (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      qty_delta integer NOT NULL CHECK (qty_delta <> 0),
      movement_type text NOT NULL CHECK (movement_type IN ('receipt', 'sale', 'sale_return', 'transfer_out',
        'transfer_in', 'adjustment', 'count', 'supplier_return', 'disposal', 'opening', 'void')),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      doc_type text NOT NULL CHECK (doc_type ~ '^[A-Z]{2,4}$'),
      doc_id uuid NOT NULL,
      doc_line_id uuid,
      business_date date NOT NULL,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX stock_movement_lot_location_idx ON stock_movement (lot_id, location_id);
    CREATE INDEX stock_movement_doc_idx ON stock_movement (doc_type, doc_id);
    CREATE INDEX stock_movement_branch_date_idx ON stock_movement (branch_id, business_date);
    CREATE TRIGGER stock_movement_never_changed BEFORE UPDATE OR DELETE ON stock_movement
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON stock_movement FROM pms_app;

    -- A movement stays inside its branch: the lot and the location are the branch's own.
    CREATE FUNCTION stock_movement_check_branch() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM lot WHERE id = NEW.lot_id AND branch_id = NEW.branch_id)
         OR NOT EXISTS (SELECT 1 FROM location WHERE id = NEW.location_id AND branch_id = NEW.branch_id) THEN
        RAISE EXCEPTION 'A stock movement''s lot and location belong to its branch' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER stock_movement_branch BEFORE INSERT ON stock_movement
      FOR EACH ROW EXECUTE FUNCTION stock_movement_check_branch();

    -- The balance follows the ledger in the same statement. Run as the owner: the API's user cannot write it.
    CREATE FUNCTION stock_balance_apply() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    BEGIN
      -- Update first: the CHECK is evaluated on a row to insert before ON CONFLICT is, so an outgoing movement
      -- must never take the INSERT path while its balance row exists.
      UPDATE stock_balance SET qty_on_hand = qty_on_hand + NEW.qty_delta, updated_at = now()
        WHERE lot_id = NEW.lot_id AND location_id = NEW.location_id;
      IF NOT FOUND THEN
        INSERT INTO stock_balance AS b (lot_id, location_id, branch_id, qty_on_hand)
          VALUES (NEW.lot_id, NEW.location_id, NEW.branch_id, NEW.qty_delta)
          ON CONFLICT (lot_id, location_id)
          DO UPDATE SET qty_on_hand = b.qty_on_hand + EXCLUDED.qty_on_hand, updated_at = now();
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER stock_movement_balance AFTER INSERT ON stock_movement
      FOR EACH ROW EXECUTE FUNCTION stock_balance_apply();

    CREATE TABLE opening_stock (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      business_date date NOT NULL,
      file_name text CHECK (length(file_name) <= 200),
      notes text CHECK (length(notes) <= 2000),
      posted_by uuid REFERENCES app_user (id),
      posted_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX opening_stock_branch_idx ON opening_stock (branch_id, posted_at);
    CREATE TRIGGER opening_stock_never_changed BEFORE UPDATE OR DELETE ON opening_stock
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON opening_stock FROM pms_app;

    CREATE TABLE opening_stock_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      opening_stock_id uuid NOT NULL REFERENCES opening_stock (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      UNIQUE (opening_stock_id, line_no)
    );
    COMMENT ON COLUMN opening_stock_line.quantity IS 'In the unit counted (product_unit_id), as entered.';
    COMMENT ON COLUMN opening_stock_line.unit_cost IS 'Cost of one of the unit counted, as entered.';
    CREATE TRIGGER opening_stock_line_never_changed BEFORE UPDATE OR DELETE ON opening_stock_line
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON opening_stock_line FROM pms_app;
  `);
};

exports.down = false;
