/**
 * Goods receipts (#53, FR-PUR-3, Phase 1 §5.1 and §8.3): what a branch received from a supplier, with or without a
 * purchase order.
 *
 * - Status: draft → posted, or cancelled from draft. A draft is entered and checked at leisure; posting creates the
 *   lots and the stock movements (ADR-0004) and moves the purchase order on, in one transaction. A posted or
 *   cancelled receipt never changes, whoever asks; a mistake is corrected by a new document.
 * - Quantities are in the unit received (a box, a carton): `paid_qty` is invoiced, `bonus_qty` comes free (G11).
 *   `unit_cost` is the invoiced cost of one paid unit. Each line becomes a lot (`lot_id`); when bonus stock does not
 *   dilute the cost (setting `purchasing.bonus_dilutes_cost`), the bonus is a second lot at no cost (`bonus_lot_id`).
 * - One supplier invoice is received once: two posted receipts of a supplier cannot carry the same invoice number.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE goods_receipt (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      purchase_order_id uuid REFERENCES purchase_order (id),
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
      supplier_invoice_no text CHECK (supplier_invoice_no ~ '^\\S(.{0,38}\\S)?$'),
      invoice_date date,
      notes text CHECK (length(notes) <= 2000),
      cancel_reason text CHECK (length(cancel_reason) <= 500),
      posted_date date,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      posted_by uuid REFERENCES app_user (id),
      posted_at timestamptz,
      cancelled_at timestamptz,
      CONSTRAINT goods_receipt_cancel_reason CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)),
      CONSTRAINT goods_receipt_posted CHECK (
        (status = 'posted') = (posted_at IS NOT NULL AND posted_date IS NOT NULL)
        AND (status <> 'posted' OR (supplier_invoice_no IS NOT NULL AND invoice_date IS NOT NULL))
      )
    );
    CREATE INDEX goods_receipt_branch_idx ON goods_receipt (branch_id, status, created_at DESC);
    CREATE INDEX goods_receipt_order_idx ON goods_receipt (purchase_order_id) WHERE purchase_order_id IS NOT NULL;
    CREATE UNIQUE INDEX goods_receipt_invoice_once ON goods_receipt (supplier_id, upper(supplier_invoice_no))
      WHERE status = 'posted';
    REVOKE DELETE ON goods_receipt FROM pms_app;

    CREATE TABLE goods_receipt_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      goods_receipt_id uuid NOT NULL REFERENCES goods_receipt (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      purchase_order_line_id uuid REFERENCES purchase_order_line (id),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      batch_no text NOT NULL CHECK (batch_no ~ '^[A-Z0-9][A-Z0-9/._-]{0,39}$'),
      mfg_date date,
      expiry_date date NOT NULL,
      expiry_precision text NOT NULL CHECK (expiry_precision IN ('day', 'month')),
      paid_qty integer NOT NULL CHECK (paid_qty >= 0),
      bonus_qty integer NOT NULL DEFAULT 0 CHECK (bonus_qty >= 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      line_total numeric(16, 2) NOT NULL CHECK (line_total >= 0),
      location_id uuid NOT NULL REFERENCES location (id),
      lot_id uuid REFERENCES lot (id),
      bonus_lot_id uuid REFERENCES lot (id),
      UNIQUE (goods_receipt_id, line_no),
      CONSTRAINT goods_receipt_line_quantity CHECK (paid_qty + bonus_qty > 0)
    );
    COMMENT ON COLUMN goods_receipt_line.paid_qty IS 'Invoiced, in the unit received (product_unit_id).';
    COMMENT ON COLUMN goods_receipt_line.bonus_qty IS 'Free of charge, in the unit received (G11).';
    COMMENT ON COLUMN goods_receipt_line.unit_cost IS 'Invoiced cost of one paid unit received.';
    COMMENT ON COLUMN goods_receipt_line.line_total IS 'paid_qty × unit_cost, to 2 places.';
    COMMENT ON COLUMN goods_receipt_line.bonus_lot_id IS 'The bonus as its own lot at no cost, when bonus does not dilute.';
    CREATE INDEX goods_receipt_line_unit_idx ON goods_receipt_line (product_unit_id);
    CREATE INDEX goods_receipt_line_order_line_idx ON goods_receipt_line (purchase_order_line_id)
      WHERE purchase_order_line_id IS NOT NULL;

    -- A posted or cancelled receipt is a record: neither it nor its lines change again.
    CREATE FUNCTION goods_receipt_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'draft' THEN
        RAISE EXCEPTION 'A % goods receipt never changes', OLD.status USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER goods_receipt_draft_only BEFORE UPDATE OR DELETE ON goods_receipt
      FOR EACH ROW EXECUTE FUNCTION goods_receipt_draft_only();

    CREATE FUNCTION goods_receipt_line_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      receipt_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.goods_receipt_id ELSE NEW.goods_receipt_id END;
    BEGIN
      IF (SELECT status FROM goods_receipt WHERE id = receipt_id) <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft goods receipt''s lines change' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER goods_receipt_line_draft_only BEFORE INSERT OR UPDATE OR DELETE ON goods_receipt_line
      FOR EACH ROW EXECUTE FUNCTION goods_receipt_line_draft_only();
  `);
};

exports.down = false;
