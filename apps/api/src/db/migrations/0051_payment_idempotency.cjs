/**
 * Idempotency keys on the money documents of M6 (#186, revised review CA-06): customer payments, supplier payments,
 * supplier credit notes and expenses, the same as a sale (0026).
 * - `idempotency_key`: made by the form once per document. Sent again, the request returns the document it made,
 *   so a lost answer or a second press never records a payment twice.
 * - `request_hash`: tells that resubmission from another request with the same key, which is refused.
 * Rows made before this migration get a random key (filled by the column default, so no UPDATE trigger fires) and a
 * hash of zeros, which no request has.
 */

const TABLES = ['customer_payment', 'supplier_payment', 'supplier_credit_note', 'expense'];

exports.up = (pgm) => {
  for (const table of TABLES) {
    pgm.sql(`
      ALTER TABLE ${table}
        ADD COLUMN idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
        ADD COLUMN request_hash text NOT NULL DEFAULT repeat('0', 64) CHECK (request_hash ~ '^[0-9a-f]{64}$');
      ALTER TABLE ${table}
        ALTER COLUMN idempotency_key DROP DEFAULT,
        ALTER COLUMN request_hash DROP DEFAULT,
        ADD CONSTRAINT ${table}_idempotency_key_key UNIQUE (idempotency_key);
      COMMENT ON COLUMN ${table}.idempotency_key IS 'Made once per document by the form: the same key cannot make a second one.';
      COMMENT ON COLUMN ${table}.request_hash IS 'SHA-256 of the request: the same key with another request is refused.';
    `);
  }
};

exports.down = false;
