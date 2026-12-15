/**
 * Dispensing orders: the two-step counter (#113, Phase 1 §5.3, §8.5; ADR-0007 point 1).
 *
 * Where `pos.counter_mode` is `two_step`, a technician or druggist prepares a dispensing order, a pharmacist
 * verifies it and a cashier takes payment, which completes an ordinary sale (#87, #112). Stock is taken and the
 * prescription's items are dispensed only then, in the sale's transaction; an order reserves nothing.
 *
 * - `dispensing_order`: numbered (`DO`), at a branch, with the prescription it dispenses, if any, and so the patient.
 *   `open` → `verified` (a pharmacist, signed in, whose qualification allows it) → `paid` (`sale_id`), or
 *   `cancelled` before it is paid. An order that dispenses no prescription has nothing to verify: it is paid open.
 * - `dispensing_order_line`: each line's unit, quantity and the prescription item it gives, in counter order. Lines
 *   do not change: an order prepared wrongly is cancelled and prepared again.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE dispensing_order (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'verified', 'paid', 'cancelled')),
      prescription_id uuid REFERENCES prescription (id),
      note text NOT NULL DEFAULT '' CHECK (note = btrim(note) AND length(note) <= 200),
      prepared_by uuid NOT NULL REFERENCES app_user (id),
      prepared_at timestamptz NOT NULL DEFAULT now(),
      verified_by uuid REFERENCES app_user (id),
      verified_at timestamptz,
      counselling_note text CHECK (counselling_note = btrim(counselling_note) AND length(counselling_note) <= 500),
      cancelled_by uuid REFERENCES app_user (id),
      cancelled_at timestamptz,
      cancel_reason text CHECK (cancel_reason = btrim(cancel_reason) AND length(cancel_reason) BETWEEN 3 AND 200),
      sale_id uuid UNIQUE REFERENCES sale (id),
      CONSTRAINT dispensing_order_verified CHECK (
        (verified_by IS NULL) = (verified_at IS NULL)
        AND (verified_by IS NULL OR prescription_id IS NOT NULL)
        AND (status <> 'verified' OR verified_by IS NOT NULL)
        AND (counselling_note IS NULL OR verified_by IS NOT NULL)
      ),
      CONSTRAINT dispensing_order_paid CHECK ((status = 'paid') = (sale_id IS NOT NULL)),
      CONSTRAINT dispensing_order_paid_verified CHECK (status <> 'paid' OR prescription_id IS NULL OR verified_by IS NOT NULL),
      CONSTRAINT dispensing_order_cancelled CHECK (
        (status = 'cancelled') = (cancelled_by IS NOT NULL)
        AND (cancelled_by IS NULL) = (cancelled_at IS NULL)
        AND (cancelled_by IS NULL) = (cancel_reason IS NULL)
      )
    );
    COMMENT ON TABLE dispensing_order IS
      'Two-step counter (#113): an order prepared, verified by a pharmacist, then paid at the cash desk as a sale.';
    COMMENT ON COLUMN dispensing_order.prescription_id IS 'The prescription the order dispenses, if any; and so the patient.';
    COMMENT ON COLUMN dispensing_order.verified_by IS 'The pharmacist who verified it; only an order that dispenses a prescription is.';
    COMMENT ON COLUMN dispensing_order.sale_id IS 'The sale its payment completed.';
    CREATE INDEX dispensing_order_branch_idx ON dispensing_order (branch_id, status, prepared_at DESC);
    CREATE INDEX dispensing_order_prescription_idx ON dispensing_order (prescription_id)
      WHERE prescription_id IS NOT NULL;

    CREATE TABLE dispensing_order_line (
      dispensing_order_id uuid NOT NULL REFERENCES dispensing_order (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 100000),
      prescription_item_id uuid REFERENCES prescription_item (id),
      PRIMARY KEY (dispensing_order_id, line_no)
    );
    CREATE INDEX dispensing_order_line_unit_idx ON dispensing_order_line (product_unit_id);
    CREATE INDEX dispensing_order_line_item_idx ON dispensing_order_line (prescription_item_id)
      WHERE prescription_item_id IS NOT NULL;

    CREATE FUNCTION dispensing_order_dispenses_its_prescription() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM dispensing_order_line l JOIN prescription_item i ON i.id = l.prescription_item_id
        WHERE l.dispensing_order_id = NEW.id AND i.prescription_id IS DISTINCT FROM NEW.prescription_id
      ) THEN
        RAISE EXCEPTION 'A line of dispensing order % gives an item of another prescription', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.prescription_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM dispensing_order_line WHERE dispensing_order_id = NEW.id AND prescription_item_id IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'Dispensing order % names a prescription but gives nothing from it', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER dispensing_order_dispenses_its_prescription AFTER INSERT ON dispensing_order
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION dispensing_order_dispenses_its_prescription();
  `);
};

exports.down = false;
