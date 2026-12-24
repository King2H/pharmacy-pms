/**
 * Batch corrections (#167, revised review CA-19): a lot number or expiry mistyped on a posted goods receipt or
 * opening stock.
 *
 * A batch's identity (product, batch number, expiry) never changes, and the ledger is append-only, so a lot cannot be
 * edited. A correction instead moves what is left of the lot, at every location, into a new lot of the corrected
 * batch, at the same unit cost and from the same document (owner's decisions of 2026-12-24):
 * - `lot.origin_lot_id`: the lot as first received, for a lot made by a correction (null otherwise). The new lot keeps
 *   its origin's source, document and cost, so it still came on its goods receipt, from its supplier: the trace,
 *   returns to the supplier and the receipt's credit follow it. Every lot of one chain shares one origin, so the
 *   mistyped and the corrected batches stay linked both ways (what was sold under the mistyped batch is found from
 *   the corrected one).
 * - `batch_correction`: the document (BCR), with the reason. Its movements are `batch_correction`, out of the
 *   mistyped lot and into the new one at each location, at the lot's cost: they change no value.
 * What was sold or moved under the mistyped batch stays as it was posted.
 */

/** The permission this migration adds and the default roles it is granted to (the test reset reads it). */
const seed = {
  PERMISSIONS: [['batches.correct', 'Correct a lot number or expiry mistyped on a receipt or opening stock']],
  GRANTS: { owner: ['batches.correct'], pharmacist: ['batches.correct'] },
};
exports.seed = seed;

const MOVEMENT_TYPES = [
  'receipt',
  'sale',
  'sale_return',
  'transfer_out',
  'transfer_in',
  'adjustment',
  'count',
  'supplier_return',
  'disposal',
  'opening',
  'void',
  'batch_correction',
];

exports.up = (pgm) => {
  for (const [code, description] of seed.PERMISSIONS) {
    pgm.sql(`INSERT INTO permission (code, description) VALUES ('${code}', '${description}')`);
  }
  for (const [role, codes] of Object.entries(seed.GRANTS)) {
    pgm.sql(`
      INSERT INTO role_permission (role_id, permission_code)
      SELECT r.id, p.code FROM role r, unnest(ARRAY[${codes.map((c) => `'${c}'`).join(', ')}]) AS p(code)
      WHERE r.code = '${role}'`);
  }
  pgm.sql(`
    ALTER TABLE lot ADD COLUMN origin_lot_id uuid REFERENCES lot (id);
    COMMENT ON COLUMN lot.origin_lot_id IS
      'For a lot made by a batch correction: the lot as first received, whose source, document and cost it keeps.';
    CREATE INDEX lot_origin_lot_id_idx ON lot (origin_lot_id) WHERE origin_lot_id IS NOT NULL;

    ALTER TABLE stock_movement DROP CONSTRAINT stock_movement_movement_type_check;
    ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_movement_type_check
      CHECK (movement_type IN (${MOVEMENT_TYPES.map((t) => `'${t}'`).join(', ')}));

    CREATE TABLE batch_correction (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      from_lot_id uuid NOT NULL REFERENCES lot (id),
      to_lot_id uuid NOT NULL UNIQUE REFERENCES lot (id),
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
      base_quantity integer NOT NULL CHECK (base_quantity > 0),
      business_date date NOT NULL,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT batch_correction_new_lot CHECK (to_lot_id <> from_lot_id)
    );
    COMMENT ON TABLE batch_correction IS
      'A lot number or expiry corrected (BCR): what was left of from_lot moved into to_lot, of the corrected batch.';
    COMMENT ON COLUMN batch_correction.base_quantity IS 'What moved, in base units, across every location.';
    CREATE INDEX batch_correction_branch_idx ON batch_correction (branch_id, created_at DESC);
    CREATE INDEX batch_correction_from_lot_idx ON batch_correction (from_lot_id);
    CREATE TRIGGER batch_correction_never_changed BEFORE UPDATE OR DELETE ON batch_correction
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON batch_correction FROM pms_app;
  `);
};

exports.down = false;
