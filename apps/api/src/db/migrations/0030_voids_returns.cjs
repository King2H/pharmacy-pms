/**
 * Voids and customer returns (#92, FR-POS-8, Phase 1 §5.8 and G16, ADR-0007 §4, ADR-0016).
 *
 * A sale is never changed: a void or a return is a document of its own, numbered, that reverses it in the ledger.
 *
 * - `sale_void` (`VOD`): the whole sale, in the shift it was made in while that shift is open, with a reason and,
 *   above `pos.void_approval_above`, a second user's approval. Its `void` movements put every lot back where it came
 *   from at the same cost; its payments are reversed, the cash out of the sale's drawer.
 * - `sale_return` (`SRT`): part or all of a sale, any time later, refunded by one method in the returner's open
 *   shift. `sale_return_line`: quantity of a sale line, at most what was sold less what earlier returns took, refunded
 *   at the line's share of what it was sold for. `sale_return_line_lot`: which of the line's lots came back and
 *   where they went: Quarantine by default, or back to where they were sold from (`restock`, a pharmacist's call for
 *   sealed, in-date packs). `sale_return` movements are at the lot's original cost, so COGS and returns net out.
 *   `rounding`: the sale's cash rounding, given back with the return that leaves nothing of the sale unreturned, so
 *   a whole sale returned refunds exactly its total.
 * - A voided sale takes no return, and a returned one no void. Every returned lot stays within what was sold of it.
 *   Both are checked at commit, whatever the order of concurrent documents.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE sale_void (
      sale_id uuid PRIMARY KEY REFERENCES sale (id),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      shift_id uuid NOT NULL REFERENCES shift (id),
      business_date date NOT NULL,
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 200),
      approval_id uuid REFERENCES approval (id),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN sale_void.shift_id IS 'The sale''s own shift: a void is made only while it is open.';

    CREATE TABLE sale_return (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      sale_id uuid NOT NULL REFERENCES sale (id),
      shift_id uuid NOT NULL REFERENCES shift (id),
      business_date date NOT NULL,
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 200),
      refund_method_id uuid NOT NULL REFERENCES payment_method (id),
      refund_reference text CHECK (btrim(refund_reference) <> '' AND length(refund_reference) <= 80),
      subtotal numeric(14, 2) NOT NULL CHECK (subtotal >= 0),
      tax_total numeric(14, 2) NOT NULL CHECK (tax_total >= 0 AND tax_total <= subtotal),
      rounding numeric(14, 2) NOT NULL CHECK (rounding > -1 AND rounding < 1),
      total numeric(14, 2) NOT NULL CHECK (total >= 0),
      idempotency_key uuid NOT NULL UNIQUE,
      request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT sale_return_total CHECK (total = subtotal + rounding)
    );
    COMMENT ON COLUMN sale_return.total IS 'What the customer was given back, by refund_method_id.';
    CREATE INDEX sale_return_sale_idx ON sale_return (sale_id);
    CREATE INDEX sale_return_branch_idx ON sale_return (branch_id, created_at DESC);

    CREATE TABLE sale_return_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_return_id uuid NOT NULL REFERENCES sale_return (id),
      sale_line_id uuid NOT NULL REFERENCES sale_line (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      base_quantity integer NOT NULL CHECK (base_quantity >= quantity),
      amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
      tax_amount numeric(14, 2) NOT NULL CHECK (tax_amount >= 0 AND tax_amount <= amount),
      disposition text NOT NULL CHECK (disposition IN ('quarantine', 'restock')),
      UNIQUE (sale_return_id, sale_line_id)
    );
    COMMENT ON COLUMN sale_return_line.amount IS 'The line''s share of what it was sold for, tax included.';

    CREATE TABLE sale_return_line_lot (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_return_line_id uuid NOT NULL REFERENCES sale_return_line (id),
      sale_line_lot_id uuid NOT NULL REFERENCES sale_line_lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      base_quantity integer NOT NULL CHECK (base_quantity > 0)
    );
    COMMENT ON COLUMN sale_return_line_lot.location_id IS 'Where the stock went back: Quarantine, or where it was sold from.';
    CREATE INDEX sale_return_line_lot_sold_idx ON sale_return_line_lot (sale_line_lot_id);

    CREATE FUNCTION sale_return_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM sale_void WHERE sale_id = NEW.sale_id) THEN
        RAISE EXCEPTION 'Return %: the sale was voided', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.subtotal IS DISTINCT FROM (SELECT sum(amount) FROM sale_return_line WHERE sale_return_id = NEW.id)
        OR NEW.tax_total IS DISTINCT FROM (SELECT sum(tax_amount) FROM sale_return_line WHERE sale_return_id = NEW.id)
      THEN
        RAISE EXCEPTION 'Return %: the lines do not add up', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (
        SELECT 1 FROM sale_return_line l
        WHERE l.sale_return_id = NEW.id
          AND (l.base_quantity IS DISTINCT FROM (
                 SELECT sum(base_quantity) FROM sale_return_line_lot WHERE sale_return_line_id = l.id)
               OR NOT EXISTS (SELECT 1 FROM sale_line s WHERE s.id = l.sale_line_id AND s.sale_id = NEW.sale_id))
      ) THEN
        RAISE EXCEPTION 'Return %: a line is not of the sale, or its lots do not add up', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (
        SELECT 1 FROM sale_line_lot sl
        JOIN sale_line s ON s.id = sl.sale_line_id
        WHERE s.sale_id = NEW.sale_id
          AND sl.base_quantity < (SELECT coalesce(sum(r.base_quantity), 0)
                                  FROM sale_return_line_lot r WHERE r.sale_line_lot_id = sl.id)
      ) THEN
        RAISE EXCEPTION 'Return %: more would come back than was sold', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_return_adds_up AFTER INSERT ON sale_return
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_return_adds_up();

    CREATE FUNCTION sale_void_alone() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM sale_return WHERE sale_id = NEW.sale_id) THEN
        RAISE EXCEPTION 'Void %: the sale has returns', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_void_alone AFTER INSERT ON sale_void
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_void_alone();

    ${['sale_void', 'sale_return', 'sale_return_line', 'sale_return_line_lot']
      .map(
        (table) => `CREATE TRIGGER ${table}_never_changed BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON ${table} FROM pms_app;`,
      )
      .join('\n    ')}
  `);
};

exports.down = false;
