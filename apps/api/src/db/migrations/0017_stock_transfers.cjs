/**
 * Stock transfers between the locations of a branch (#63, FR-INV-3, Phase 1 §8.4).
 *
 * A draft names lots and quantities (in a unit of the lot's product); posting writes a `transfer_out` movement at
 * the source and a `transfer_in` at the destination for each line, in one transaction, at the lot's cost. A posted
 * or cancelled transfer, and its lines, never change again (triggers); none is deleted.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE stock_transfer (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      from_location_id uuid NOT NULL REFERENCES location (id),
      to_location_id uuid NOT NULL REFERENCES location (id),
      status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'cancelled')),
      notes text CHECK (length(notes) <= 500),
      cancel_reason text CHECK (length(cancel_reason) <= 500),
      posted_date date,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      posted_by uuid REFERENCES app_user (id),
      posted_at timestamptz,
      cancelled_at timestamptz,
      CONSTRAINT stock_transfer_two_locations CHECK (from_location_id <> to_location_id),
      CONSTRAINT stock_transfer_cancel_reason CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)),
      CONSTRAINT stock_transfer_posted CHECK ((status = 'posted') = (posted_at IS NOT NULL AND posted_date IS NOT NULL))
    );
    CREATE INDEX stock_transfer_branch_idx ON stock_transfer (branch_id, status, created_at DESC);
    CREATE TRIGGER stock_transfer_updated_at BEFORE UPDATE ON stock_transfer
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON stock_transfer FROM pms_app;

    CREATE TABLE stock_transfer_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      stock_transfer_id uuid NOT NULL REFERENCES stock_transfer (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      lot_id uuid NOT NULL REFERENCES lot (id),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      base_quantity integer NOT NULL CHECK (base_quantity > 0),
      UNIQUE (stock_transfer_id, line_no),
      UNIQUE (stock_transfer_id, lot_id)
    );
    COMMENT ON COLUMN stock_transfer_line.quantity IS 'In the unit chosen (product_unit_id).';
    COMMENT ON COLUMN stock_transfer_line.base_quantity IS 'quantity × the unit''s factor: what moves.';
    CREATE INDEX stock_transfer_line_lot_idx ON stock_transfer_line (lot_id);

    CREATE FUNCTION stock_transfer_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'draft' THEN
        RAISE EXCEPTION 'A % stock transfer never changes', OLD.status USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER stock_transfer_draft_only BEFORE UPDATE OR DELETE ON stock_transfer
      FOR EACH ROW EXECUTE FUNCTION stock_transfer_draft_only();

    CREATE FUNCTION stock_transfer_line_draft_only() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      transfer_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.stock_transfer_id ELSE NEW.stock_transfer_id END;
    BEGIN
      IF (SELECT status FROM stock_transfer WHERE id = transfer_id) <> 'draft' THEN
        RAISE EXCEPTION 'Only a draft stock transfer''s lines change' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER stock_transfer_line_draft_only BEFORE INSERT OR UPDATE OR DELETE ON stock_transfer_line
      FOR EACH ROW EXECUTE FUNCTION stock_transfer_line_draft_only();
  `);
};

exports.down = false;
