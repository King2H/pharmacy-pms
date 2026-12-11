/**
 * Stock counts (#66, FR-INV-5, Phase 1 §5.7 and §8.4).
 *
 * A count covers a scope: one location or all, every product, one category or chosen products. When it starts, the
 * lots the branch holds in that scope become its lines; others can be added while counting. Counting does not stop
 * selling: each line keeps when it was counted, and posting reconciles the movements since then. Counters never see
 * the expected quantities (the API leaves them out). A finished count is reviewed by someone with
 * `inventory.adjust_approve` who counted none of it; posting writes a `count` movement for each line that differs,
 * at the lot's cost.
 *
 * Status: open (counting) → submitted (to review; can go back to open) → posted; open or submitted → cancelled.
 * A posted or cancelled count, and its lines, never change again (triggers).
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE stock_count (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      location_id uuid REFERENCES location (id),
      category_id uuid REFERENCES product_category (id),
      note text CHECK (length(note) <= 500),
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'posted', 'cancelled')),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      submitted_by uuid REFERENCES app_user (id),
      submitted_at timestamptz,
      reopen_reason text CHECK (length(reopen_reason) <= 500),
      posted_by uuid REFERENCES app_user (id),
      posted_at timestamptz,
      posted_date date,
      cancelled_by uuid REFERENCES app_user (id),
      cancelled_at timestamptz,
      cancel_reason text CHECK (length(cancel_reason) <= 500),
      CONSTRAINT stock_count_posted CHECK ((status = 'posted') = (posted_at IS NOT NULL AND posted_date IS NOT NULL)),
      CONSTRAINT stock_count_cancelled CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)),
      -- Nobody approves their own count (Phase 1 §4.3); the service also refuses anyone who counted a line.
      CONSTRAINT stock_count_reviewed_by_someone_else CHECK (posted_by <> created_by)
    );
    COMMENT ON COLUMN stock_count.location_id IS 'The one location counted; null: every location of the branch.';
    COMMENT ON COLUMN stock_count.category_id IS 'Only this category''s products; null: every product (or those chosen).';
    CREATE INDEX stock_count_branch_idx ON stock_count (branch_id, status, created_at DESC);
    CREATE TRIGGER stock_count_updated_at BEFORE UPDATE ON stock_count
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON stock_count FROM pms_app;

    -- Chosen products (a cycle count of a few products); none: the whole scope.
    CREATE TABLE stock_count_product (
      stock_count_id uuid NOT NULL REFERENCES stock_count (id),
      product_id uuid NOT NULL REFERENCES product (id),
      PRIMARY KEY (stock_count_id, product_id)
    );
    REVOKE UPDATE, DELETE ON stock_count_product FROM pms_app;

    CREATE TABLE stock_count_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      stock_count_id uuid NOT NULL REFERENCES stock_count (id),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      counted_qty integer CHECK (counted_qty >= 0),
      counted_by uuid REFERENCES app_user (id),
      counted_at timestamptz,
      expected_qty integer CHECK (expected_qty >= 0),
      unit_cost numeric(14, 4) CHECK (unit_cost >= 0),
      UNIQUE (stock_count_id, lot_id, location_id),
      CONSTRAINT stock_count_line_counted CHECK ((counted_qty IS NULL) = (counted_at IS NULL)),
      CONSTRAINT stock_count_line_posted CHECK ((expected_qty IS NULL) = (unit_cost IS NULL))
    );
    COMMENT ON COLUMN stock_count_line.counted_qty IS 'Base units found, as last counted; null: not counted yet.';
    COMMENT ON COLUMN stock_count_line.expected_qty IS
      'Set when posted: what the ledger held when the line was counted (the balance less the movements since).';
    CREATE INDEX stock_count_line_lot_idx ON stock_count_line (lot_id, location_id);
    REVOKE DELETE ON stock_count_line FROM pms_app;

    CREATE FUNCTION stock_count_unfinished_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status IN ('posted', 'cancelled') THEN
        RAISE EXCEPTION 'A % stock count never changes', OLD.status USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER stock_count_unfinished_only BEFORE UPDATE OR DELETE ON stock_count
      FOR EACH ROW EXECUTE FUNCTION stock_count_unfinished_only();

    CREATE FUNCTION stock_count_line_unfinished_only() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      count_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.stock_count_id ELSE NEW.stock_count_id END;
    BEGIN
      IF (SELECT status FROM stock_count WHERE id = count_id) IN ('posted', 'cancelled') THEN
        RAISE EXCEPTION 'A finished stock count''s lines never change' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END $$;
    CREATE TRIGGER stock_count_line_unfinished_only BEFORE INSERT OR UPDATE OR DELETE ON stock_count_line
      FOR EACH ROW EXECUTE FUNCTION stock_count_line_unfinished_only();
  `);
};

exports.down = false;
