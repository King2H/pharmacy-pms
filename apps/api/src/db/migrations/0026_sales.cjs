/**
 * Counter sales (#87, FR-POS-2, FR-POS-3, FR-POS-6, Phase 1 §5.2 and §8.5, ADR-0004, ADR-0006, ADR-0007, ADR-0016).
 *
 * A sale is completed in one transaction and never changed afterwards: a void or a return (#92) is a document of its
 * own that reverses it.
 *
 * - `sale`: numbered, in the seller's open shift. `total` = `subtotal` + `rounding` (cash rounding). The same
 *   `idempotency_key` cannot make a second sale; `request_hash` tells a resubmission from another request.
 * - `sale_line`: a sellable unit at the price in force, tax included; the rate and the tax in the line are kept
 *   (ADR-0006). `base_quantity` is quantity × the unit's factor.
 * - `sale_line_lot`: which lots each line came from, at their cost. The `sale` stock movements carry the same
 *   figures (ADR-0016 §4: a copy for the document, written from the same allocation and checked by a test).
 * - `sale_payment`: what each method paid. Cash keeps what was tendered and the change.
 * - At commit, a sale must add up: its lines to the subtotal, its payments to the total, and each line's lots to the
 *   line's base quantity.
 * - `cash_movement` also records the cash a sale takes into its shift's drawer (`sale`) and, from #92, the cash
 *   refunds pay out (`refund`), referring to their document: the shift's expected cash is read from its own
 *   ledger, and the shifts module never reads the sales tables (ADR-0015).
 */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE cash_movement DROP CONSTRAINT cash_movement_kind_check;
    ALTER TABLE cash_movement ALTER COLUMN reason DROP NOT NULL;
    ALTER TABLE cash_movement
      ADD COLUMN doc_type text CHECK (doc_type ~ '^[A-Z]{3}$'),
      ADD COLUMN doc_id uuid,
      ADD CONSTRAINT cash_movement_kind_check CHECK (kind IN ('pay_in', 'pay_out', 'sale', 'refund')),
      ADD CONSTRAINT cash_movement_source CHECK (
        CASE WHEN kind IN ('pay_in', 'pay_out') THEN reason IS NOT NULL AND doc_id IS NULL AND doc_type IS NULL
             ELSE doc_id IS NOT NULL AND doc_type IS NOT NULL END
      );
    COMMENT ON COLUMN cash_movement.doc_id IS 'The sale or refund the cash came with; null for a pay-in or pay-out.';
    CREATE UNIQUE INDEX cash_movement_document_key ON cash_movement (doc_type, doc_id) WHERE doc_id IS NOT NULL;

    CREATE TABLE sale (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      shift_id uuid NOT NULL REFERENCES shift (id),
      business_date date NOT NULL,
      subtotal numeric(14, 2) NOT NULL CHECK (subtotal > 0),
      tax_total numeric(14, 2) NOT NULL CHECK (tax_total >= 0 AND tax_total <= subtotal),
      rounding numeric(14, 2) NOT NULL CHECK (rounding > -1 AND rounding < 1),
      total numeric(14, 2) NOT NULL CHECK (total > 0),
      idempotency_key uuid NOT NULL UNIQUE,
      request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT sale_total CHECK (total = subtotal + rounding)
    );
    COMMENT ON COLUMN sale.subtotal IS 'The lines added up, tax included.';
    COMMENT ON COLUMN sale.rounding IS 'Cash rounding (pos.cash_rounding): what it added to the subtotal, or took off.';
    COMMENT ON COLUMN sale.request_hash IS 'SHA-256 of the request: the same key with another request is refused.';
    CREATE INDEX sale_branch_idx ON sale (branch_id, created_at DESC);
    CREATE INDEX sale_shift_idx ON sale (shift_id);

    CREATE TABLE sale_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_id uuid NOT NULL REFERENCES sale (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      product_id uuid NOT NULL REFERENCES product (id),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      base_quantity integer NOT NULL CHECK (base_quantity >= quantity),
      unit_price numeric(14, 2) NOT NULL CHECK (unit_price > 0),
      tax_category text NOT NULL CHECK (tax_category IN ('standard', 'exempt', 'zero_rated')),
      tax_rate numeric(5, 2) NOT NULL CHECK (tax_rate >= 0 AND tax_rate < 100),
      tax_amount numeric(14, 2) NOT NULL CHECK (tax_amount >= 0),
      line_total numeric(14, 2) NOT NULL,
      fefo_override_reason text CHECK (btrim(fefo_override_reason) <> '' AND length(fefo_override_reason) <= 200),
      UNIQUE (sale_id, line_no),
      CONSTRAINT sale_line_total CHECK (line_total = quantity * unit_price AND tax_amount <= line_total)
    );
    COMMENT ON COLUMN sale_line.unit_price IS 'Price of one of the unit sold, tax included.';
    COMMENT ON COLUMN sale_line.tax_amount IS 'The tax included in the line total, at tax_rate percent.';
    CREATE INDEX sale_line_product_idx ON sale_line (product_id);

    CREATE TABLE sale_line_lot (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_line_id uuid NOT NULL REFERENCES sale_line (id),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      base_quantity integer NOT NULL CHECK (base_quantity > 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      UNIQUE (sale_line_id, lot_id, location_id)
    );
    COMMENT ON TABLE sale_line_lot IS 'The lots a line was sold from: cost of goods sold and traceability (recalls).';
    CREATE INDEX sale_line_lot_lot_idx ON sale_line_lot (lot_id);

    CREATE TABLE sale_payment (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_id uuid NOT NULL REFERENCES sale (id),
      payment_method_id uuid NOT NULL REFERENCES payment_method (id),
      amount numeric(14, 2) NOT NULL CHECK (amount > 0),
      reference text CHECK (btrim(reference) <> '' AND length(reference) <= 80),
      tendered numeric(14, 2),
      change_given numeric(14, 2),
      UNIQUE (sale_id, payment_method_id),
      CONSTRAINT sale_payment_change CHECK (
        (tendered IS NULL AND change_given IS NULL)
        OR (tendered >= amount AND change_given = tendered - amount)
      )
    );
    COMMENT ON COLUMN sale_payment.tendered IS 'Cash: what the customer handed over.';
    CREATE INDEX sale_payment_sale_idx ON sale_payment (sale_id);

    CREATE FUNCTION sale_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.subtotal IS DISTINCT FROM (SELECT sum(line_total) FROM sale_line WHERE sale_id = NEW.id) THEN
        RAISE EXCEPTION 'Sale %: the lines do not add up to the subtotal', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.total IS DISTINCT FROM (SELECT sum(amount) FROM sale_payment WHERE sale_id = NEW.id) THEN
        RAISE EXCEPTION 'Sale %: the payments do not add up to the total', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (
        SELECT 1 FROM sale_line l
        WHERE l.sale_id = NEW.id
          AND l.base_quantity IS DISTINCT FROM (SELECT sum(base_quantity) FROM sale_line_lot WHERE sale_line_id = l.id)
      ) THEN
        RAISE EXCEPTION 'Sale %: a line''s lots do not add up to its quantity', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_adds_up AFTER INSERT ON sale
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_adds_up();

    ${['sale', 'sale_line', 'sale_line_lot', 'sale_payment']
      .map(
        (table) => `CREATE TRIGGER ${table}_never_changed BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON ${table} FROM pms_app;`,
      )
      .join('\n    ')}
  `);
};

exports.down = false;
