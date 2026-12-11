/**
 * Low-stock alerts (#83, FR-INV-6).
 *
 * - `low_stock_check` is the record of the daily low-stock check at a branch: one row per business date, with the
 *   products whose usable stock was at or below their reorder level that day. The next check compares with it, so
 *   an alert names only products that fell there since, not the same ones every day. Quantities are not stored:
 *   they always come from the stock ledger.
 * - `alert` gains the kind `low_stock`.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE low_stock_check (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      business_date date NOT NULL,
      product_ids uuid[] NOT NULL,
      ran_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT low_stock_check_once_a_day UNIQUE (branch_id, business_date)
    );
    COMMENT ON TABLE low_stock_check IS 'One daily low-stock check per branch and business date: the products low that day.';
    CREATE TRIGGER low_stock_check_never_changes BEFORE UPDATE OR DELETE ON low_stock_check
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON low_stock_check FROM pms_app;

    ALTER TABLE alert DROP CONSTRAINT alert_kind_check;
    ALTER TABLE alert ADD CONSTRAINT alert_kind_check CHECK (kind IN ('expired_quarantined', 'near_expiry', 'low_stock'));
  `);
};

exports.down = false;
