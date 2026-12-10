/**
 * Stock adjustments with reason codes and approval thresholds (#65, FR-INV-4, Phase 1 §8.4, ADR-0010).
 *
 * - `role.adjustment_limit`: the value at lot cost of an adjustment a role may post alone; above it a second
 *   user with `inventory.adjust_approve` approves it. Null is no limit. A user's limit is the highest of their
 *   active roles that grant `inventory.adjust`. New roles start at 0: every adjustment needs approval until the
 *   pharmacy sets a limit.
 * - `stock_adjustment` / `_line`: posted when created, as `adjustment` movements at the lot's cost; never
 *   changed or deleted (a mistake is corrected by another adjustment). `found` stock without a lot creates one
 *   (source `found`).
 */

// The default roles' limits, read by the tests to restore the roles between tests.
const ADJUSTMENT_LIMITS = { owner: null, pharmacist: '1000.00', inventory_manager: '5000.00' };
exports.seed = { ADJUSTMENT_LIMITS };

const REASONS = ['damage', 'breakage', 'loss', 'found', 'correction'];

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE role ADD COLUMN adjustment_limit numeric(14, 2) DEFAULT 0
      CONSTRAINT role_adjustment_limit_not_negative CHECK (adjustment_limit >= 0);
    COMMENT ON COLUMN role.adjustment_limit IS
      'Value at cost of a stock adjustment this role may post without approval; null is no limit.';

    CREATE TABLE stock_adjustment (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      reason text NOT NULL CHECK (reason IN (${REASONS.map((r) => `'${r}'`).join(', ')})),
      note text NOT NULL CHECK (btrim(note) <> '' AND length(note) <= 500),
      business_date date NOT NULL,
      value numeric(18, 4) NOT NULL CHECK (value >= 0),
      approval_id uuid UNIQUE REFERENCES approval (id),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN stock_adjustment.value IS 'Sum of the lines'' values at lot cost, in or out alike.';
    CREATE INDEX stock_adjustment_branch_idx ON stock_adjustment (branch_id, created_at DESC);
    CREATE TRIGGER stock_adjustment_never_changed BEFORE UPDATE OR DELETE ON stock_adjustment
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON stock_adjustment FROM pms_app;

    CREATE TABLE stock_adjustment_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      stock_adjustment_id uuid NOT NULL REFERENCES stock_adjustment (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity <> 0),
      base_quantity integer NOT NULL CHECK (base_quantity <> 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      CONSTRAINT stock_adjustment_line_one_direction CHECK (sign(quantity) = sign(base_quantity)),
      UNIQUE (stock_adjustment_id, line_no),
      UNIQUE (stock_adjustment_id, lot_id, location_id)
    );
    COMMENT ON COLUMN stock_adjustment_line.quantity IS 'In the unit chosen (product_unit_id): above zero in, below out.';
    COMMENT ON COLUMN stock_adjustment_line.base_quantity IS 'quantity × the unit''s factor: what moves.';
    CREATE INDEX stock_adjustment_line_lot_idx ON stock_adjustment_line (lot_id);
    CREATE TRIGGER stock_adjustment_line_never_changed BEFORE UPDATE OR DELETE ON stock_adjustment_line
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON stock_adjustment_line FROM pms_app;
  `);
  for (const [code, limit] of Object.entries(ADJUSTMENT_LIMITS)) {
    pgm.sql(`UPDATE role SET adjustment_limit = ${limit === null ? 'NULL' : `'${limit}'`} WHERE code = '${code}'`);
  }
};

exports.down = false;
