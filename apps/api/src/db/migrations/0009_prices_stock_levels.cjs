/**
 * Selling prices, markup caps and stock levels (#40, FR-PRD-5, FR-PRD-6, R11).
 *
 * - `product_price`: the selling price of a sellable unit from a moment on. Rows are history: never changed
 *   or deleted, except that a price not yet in force may be cancelled. The price in force is the latest
 *   uncancelled one that has started. Prices apply to every branch (V1); a branch column can be added when a
 *   pharmacy needs prices that differ by branch.
 * - `category_markup_cap`: an optional maximum markup over cost per product category (R11). Owned by pricing,
 *   kept apart from the reference list it points to. Whether a price above it warns or is refused is the
 *   setting `pricing.markup_cap_mode`.
 * - `stock_level`: a product's minimum stock and reorder level at a branch, in base units.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE product_price (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      price numeric(14, 2) NOT NULL CHECK (price > 0),
      effective_from timestamptz NOT NULL,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      cancelled_by uuid REFERENCES app_user (id),
      cancelled_at timestamptz,
      CONSTRAINT product_price_cancelled CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
      -- History is never backdated: a price starts when it is set or later.
      CONSTRAINT product_price_not_backdated CHECK (effective_from >= created_at - interval '1 minute'),
      CONSTRAINT product_price_cancel_before_start CHECK (cancelled_at IS NULL OR cancelled_at < effective_from)
    );
    CREATE UNIQUE INDEX product_price_start_idx ON product_price (product_unit_id, effective_from)
      WHERE cancelled_at IS NULL;
    REVOKE DELETE ON product_price FROM pms_app;

    -- A price row is history: only a cancellation may be recorded on it, once.
    CREATE FUNCTION product_price_history() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.product_unit_id <> OLD.product_unit_id OR NEW.price <> OLD.price
        OR NEW.effective_from <> OLD.effective_from OR NEW.created_at <> OLD.created_at
        OR NEW.created_by IS DISTINCT FROM OLD.created_by OR OLD.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'A price is history: it can only be cancelled before it starts'
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER product_price_history BEFORE UPDATE ON product_price
      FOR EACH ROW EXECUTE FUNCTION product_price_history();

    CREATE TABLE category_markup_cap (
      category_id uuid PRIMARY KEY REFERENCES product_category (id),
      max_markup_percent numeric(7, 2) NOT NULL CHECK (max_markup_percent >= 0 AND max_markup_percent <= 10000),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TRIGGER category_markup_cap_updated_at BEFORE UPDATE ON category_markup_cap
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    CREATE TABLE stock_level (
      product_id uuid NOT NULL REFERENCES product (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      min_stock integer NOT NULL CHECK (min_stock >= 0),
      reorder_level integer NOT NULL CHECK (reorder_level >= min_stock),
      reorder_qty integer CHECK (reorder_qty > 0),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (product_id, branch_id)
    );
    CREATE TRIGGER stock_level_updated_at BEFORE UPDATE ON stock_level
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON stock_level FROM pms_app;
  `);
};

exports.down = false;
