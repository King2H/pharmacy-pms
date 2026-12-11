/**
 * Disposals and returns to the supplier (#68, FR-BAT-6, FR-PUR-5, R5, Phase 1 §5.4–5.5 and §8.4, ADR-0004).
 *
 * Stock in Quarantine leaves the pharmacy only by one of these two documents. Both are posted when recorded, take
 * whole base units of lots at a Quarantine location at the lots' cost, and are never changed or deleted.
 *
 * - `disposal` / `_line`: how the stock was destroyed, who witnessed it (two or more) and the authority's
 *   reference; `disposal` movements.
 * - `supplier_return` / `_line`: stock going back to a supplier, as `supplier_return` movements. A line keeps the
 *   goods receipt its lot came on (null for opening or found stock). `credit_due` is what the supplier owes for the
 *   goods: their cost plus the VAT share of the invoice they were bought on.
 * - `supplier_credit_note.supplier_return_id`: the credit notes a return raised (payables), one per invoice. The
 *   link is checked at commit: the return is recorded once its credit notes are known.
 */

const METHODS = ['incineration', 'encapsulation', 'inertization', 'landfill', 'sewer', 'authority_collection', 'other'];
const REASONS = ['expired', 'near_expiry', 'recalled', 'damaged', 'wrong_item', 'other'];
const list = (values) => values.map((value) => `'${value}'`).join(', ');

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE disposal (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      business_date date NOT NULL,
      disposed_on date NOT NULL CHECK (disposed_on <= business_date),
      method text NOT NULL CHECK (method IN (${list(METHODS)})),
      method_note text CHECK (length(method_note) <= 500),
      witnesses jsonb NOT NULL CHECK (jsonb_typeof(witnesses) = 'array' AND jsonb_array_length(witnesses) BETWEEN 2 AND 6),
      authority_reference text CHECK (length(authority_reference) <= 80),
      note text CHECK (length(note) <= 1000),
      value numeric(18, 4) NOT NULL CHECK (value >= 0),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT disposal_other_method_explained CHECK (method <> 'other' OR method_note IS NOT NULL)
    );
    COMMENT ON COLUMN disposal.witnesses IS 'Who saw it destroyed: [{"name", "role"}], two to six people.';
    COMMENT ON COLUMN disposal.value IS 'Cost of the stock destroyed.';
    CREATE INDEX disposal_branch_idx ON disposal (branch_id, created_at DESC);
    CREATE TRIGGER disposal_never_changed BEFORE UPDATE OR DELETE ON disposal
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON disposal FROM pms_app;

    CREATE TABLE disposal_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      disposal_id uuid NOT NULL REFERENCES disposal (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      UNIQUE (disposal_id, line_no),
      UNIQUE (disposal_id, lot_id, location_id)
    );
    COMMENT ON COLUMN disposal_line.quantity IS 'Base units destroyed.';
    CREATE INDEX disposal_line_lot_idx ON disposal_line (lot_id);
    CREATE TRIGGER disposal_line_never_changed BEFORE UPDATE OR DELETE ON disposal_line
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON disposal_line FROM pms_app;

    CREATE TABLE supplier_return (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      business_date date NOT NULL,
      reason text NOT NULL CHECK (reason IN (${list(REASONS)})),
      note text CHECK (length(note) <= 1000),
      supplier_reference text CHECK (length(supplier_reference) <= 40),
      request_credit boolean NOT NULL,
      value numeric(18, 4) NOT NULL CHECK (value >= 0),
      credit_due numeric(16, 2) NOT NULL CHECK (credit_due >= 0),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN supplier_return.value IS 'Cost of the stock returned.';
    COMMENT ON COLUMN supplier_return.credit_due IS
      'What the supplier owes for the goods: their cost plus the VAT share of the invoice they were bought on.';
    CREATE INDEX supplier_return_branch_idx ON supplier_return (branch_id, created_at DESC);
    CREATE INDEX supplier_return_supplier_idx ON supplier_return (supplier_id);
    CREATE TRIGGER supplier_return_never_changed BEFORE UPDATE OR DELETE ON supplier_return
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON supplier_return FROM pms_app;

    CREATE TABLE supplier_return_line (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      supplier_return_id uuid NOT NULL REFERENCES supplier_return (id),
      line_no integer NOT NULL CHECK (line_no >= 1),
      lot_id uuid NOT NULL REFERENCES lot (id),
      location_id uuid NOT NULL REFERENCES location (id),
      quantity integer NOT NULL CHECK (quantity > 0),
      unit_cost numeric(14, 4) NOT NULL CHECK (unit_cost >= 0),
      goods_receipt_id uuid REFERENCES goods_receipt (id),
      UNIQUE (supplier_return_id, line_no),
      UNIQUE (supplier_return_id, lot_id, location_id)
    );
    COMMENT ON COLUMN supplier_return_line.quantity IS 'Base units returned.';
    COMMENT ON COLUMN supplier_return_line.goods_receipt_id IS 'The receipt the lot came on; null for opening or found stock.';
    CREATE INDEX supplier_return_line_lot_idx ON supplier_return_line (lot_id);
    CREATE TRIGGER supplier_return_line_never_changed BEFORE UPDATE OR DELETE ON supplier_return_line
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON supplier_return_line FROM pms_app;

    ALTER TABLE supplier_credit_note ADD COLUMN supplier_return_id uuid
      REFERENCES supplier_return (id) DEFERRABLE INITIALLY DEFERRED;
    COMMENT ON COLUMN supplier_credit_note.supplier_return_id IS 'The return to the supplier that raised it, if any.';
    CREATE INDEX supplier_credit_note_return_idx ON supplier_credit_note (supplier_return_id)
      WHERE supplier_return_id IS NOT NULL;
  `);
};

exports.down = false;
