/**
 * Purchase orders (#52, FR-PUR-2, Phase 1 §8.3): what a branch asks a supplier for, in purchase units.
 *
 * - Status: draft → sent → partially_received → closed, or cancelled from draft or sent. Only a draft's header and
 *   lines change; afterwards the order is a record of what was asked for. Goods receipts (#53) fill
 *   `received_base_qty` and move the status on.
 * - The number (B01-PO-2026-000001) is taken when the order is created, so a draft can be talked about; a cancelled
 *   order keeps it. Orders are never deleted.
 * - `est_unit_cost` is the expected cost of one purchase unit, a planning figure; the cost that counts is the one on
 *   the goods receipt.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE purchase_order (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      status text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'sent', 'partially_received', 'closed', 'cancelled')),
      order_date date NOT NULL,
      expected_date date CHECK (expected_date >= order_date),
      notes text CHECK (length(notes) <= 2000),
      cancel_reason text CHECK (length(cancel_reason) <= 500),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      sent_at timestamptz,
      closed_at timestamptz,
      cancelled_at timestamptz,
      CONSTRAINT purchase_order_cancel_reason CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL))
    );
    CREATE INDEX purchase_order_branch_status_idx ON purchase_order (branch_id, status, order_date DESC);
    CREATE INDEX purchase_order_supplier_idx ON purchase_order (supplier_id);
    REVOKE DELETE ON purchase_order FROM pms_app;

    CREATE TABLE purchase_order_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      purchase_order_id uuid NOT NULL REFERENCES purchase_order (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      est_unit_cost numeric(14, 4) CHECK (est_unit_cost >= 0),
      received_base_qty integer NOT NULL DEFAULT 0 CHECK (received_base_qty >= 0),
      UNIQUE (purchase_order_id, line_no)
    );
    COMMENT ON COLUMN purchase_order_line.quantity IS 'In the purchase unit (product_unit_id).';
    COMMENT ON COLUMN purchase_order_line.est_unit_cost IS 'Expected cost of one purchase unit; a planning figure.';
    COMMENT ON COLUMN purchase_order_line.received_base_qty IS 'Base units received against this line (#53).';
    CREATE INDEX purchase_order_line_unit_idx ON purchase_order_line (product_unit_id);

    -- A draft's lines are replaced as a whole; once the order is sent they never change, whoever asks.
    CREATE FUNCTION purchase_order_line_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      order_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.purchase_order_id ELSE NEW.purchase_order_id END;
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW.received_base_qty <> OLD.received_base_qty
         AND (NEW.purchase_order_id, NEW.line_no, NEW.product_unit_id, NEW.quantity, NEW.est_unit_cost)
             IS NOT DISTINCT FROM (OLD.purchase_order_id, OLD.line_no, OLD.product_unit_id, OLD.quantity, OLD.est_unit_cost)
      THEN
        RETURN NEW; -- receiving (#53)
      END IF;
      IF (SELECT status FROM purchase_order WHERE id = order_id) <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft purchase order''s lines change' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER purchase_order_line_draft_only BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_line
      FOR EACH ROW EXECUTE FUNCTION purchase_order_line_draft_only();
  `);
};

exports.down = false;
