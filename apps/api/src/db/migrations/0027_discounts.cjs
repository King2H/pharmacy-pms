/**
 * Discounts at the counter (#89, FR-POS-4, ADR-0007 §7, ADR-0010).
 *
 * - `role.discount_limit_percent`: the share of a line's price a role may take off without approval, in percent.
 *   Null is no limit. A user's limit is the highest of their active roles that grant `pos.discount`; without it
 *   the limit is 0. Above it a second user whose own limit covers the discount approves it.
 * - `sale_line.discount`: the line's own discount; `sale_line.sale_discount`: the line's share of the sale
 *   discount, spread over the lines in proportion to what is left of them, so each line keeps its own tax
 *   (ADR-0006). The line total is what is left: quantity × unit price − both.
 * - `sale.discount_total`: both added up over the lines; `sale.discount_approval_id`: the approval of a discount
 *   above the seller's limit.
 */

// The default roles' limits, read by the tests to restore the roles between tests.
const DISCOUNT_LIMITS = { owner: null, pharmacist: '10.00', technician: '5.00', cashier: '5.00' };
exports.seed = { DISCOUNT_LIMITS };

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE role ADD COLUMN discount_limit_percent numeric(5, 2) DEFAULT 0
      CONSTRAINT role_discount_limit_percent_range CHECK (discount_limit_percent >= 0 AND discount_limit_percent <= 100);
    COMMENT ON COLUMN role.discount_limit_percent IS
      'Share of a line''s price this role may take off at the counter without approval, in percent; null is no limit.';

    ALTER TABLE sale_line
      ADD COLUMN discount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
      ADD COLUMN sale_discount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (sale_discount >= 0),
      DROP CONSTRAINT sale_line_total,
      ADD CONSTRAINT sale_line_total CHECK (
        line_total = quantity * unit_price - discount - sale_discount AND line_total >= 0 AND tax_amount <= line_total
      );
    COMMENT ON COLUMN sale_line.discount IS 'The line''s own discount.';
    COMMENT ON COLUMN sale_line.sale_discount IS 'The line''s share of the sale discount.';

    ALTER TABLE sale
      ADD COLUMN discount_total numeric(14, 2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
      ADD COLUMN discount_approval_id uuid REFERENCES approval (id);
    COMMENT ON COLUMN sale.discount_total IS 'The lines'' discounts and shares of the sale discount, added up.';
    COMMENT ON COLUMN sale.discount_approval_id IS 'The approval of a discount above the seller''s limit.';

    CREATE OR REPLACE FUNCTION sale_adds_up() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.subtotal IS DISTINCT FROM (SELECT sum(line_total) FROM sale_line WHERE sale_id = NEW.id) THEN
        RAISE EXCEPTION 'Sale %: the lines do not add up to the subtotal', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.discount_total IS DISTINCT FROM (
        SELECT sum(discount + sale_discount) FROM sale_line WHERE sale_id = NEW.id
      ) THEN
        RAISE EXCEPTION 'Sale %: the lines'' discounts do not add up to the discount total', NEW.number
          USING ERRCODE = 'check_violation';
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
  `);
  for (const [code, limit] of Object.entries(DISCOUNT_LIMITS)) {
    pgm.sql(
      `UPDATE role SET discount_limit_percent = ${limit === null ? 'NULL' : `'${limit}'`} WHERE code = '${code}'`,
    );
  }
};

exports.down = false;
