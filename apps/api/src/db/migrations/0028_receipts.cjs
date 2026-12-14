/**
 * Receipts (#90, FR-POS-7, ADR-0006, ADR-0013).
 *
 * - `sale_receipt`: the receipt a sale was issued, in the sale's own transaction, by a `ReceiptIssuer`. V1's issuer is
 *   `internal`: a receipt printed by the pharmacy, labelled "not a tax receipt". A fiscal issuer (the Ministry of
 *   Revenues' e-invoicing, ADR-0013) will fill `fiscal_number` and `fiscal_qr` without changing sales.
 * - `receipt_print`: each time the receipt was printed, numbered from 1. The first print is the original; every
 *   later one is a COPY, and is audited.
 * - Sales made before this migration are given an internal receipt issued when they were made.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE sale_receipt (
      sale_id uuid PRIMARY KEY REFERENCES sale (id),
      issuer text NOT NULL CHECK (issuer IN ('internal')),
      fiscal_number text CHECK (btrim(fiscal_number) <> ''),
      fiscal_qr text CHECK (btrim(fiscal_qr) <> ''),
      issued_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT sale_receipt_internal_not_fiscal CHECK (
        issuer <> 'internal' OR (fiscal_number IS NULL AND fiscal_qr IS NULL)
      )
    );
    COMMENT ON TABLE sale_receipt IS 'The receipt a sale was issued: internal in V1, fiscal once an adapter is active.';
    COMMENT ON COLUMN sale_receipt.fiscal_number IS 'The registration number a fiscal issuer returned; null for internal.';

    CREATE TABLE receipt_print (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      sale_id uuid NOT NULL REFERENCES sale_receipt (sale_id),
      print_no integer NOT NULL CHECK (print_no >= 1),
      width text NOT NULL CHECK (width IN ('58', '80')),
      language text NOT NULL CHECK (language IN ('am', 'en')),
      printed_by uuid NOT NULL REFERENCES app_user (id),
      printed_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (sale_id, print_no)
    );
    COMMENT ON COLUMN receipt_print.print_no IS 'Counted from 1 per receipt: 1 is the original, any later print a COPY.';

    INSERT INTO sale_receipt (sale_id, issuer, issued_at) SELECT id, 'internal', created_at FROM sale;

    ${['sale_receipt', 'receipt_print']
      .map(
        (table) => `CREATE TRIGGER ${table}_never_changed BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON ${table} FROM pms_app;`,
      )
      .join('\n    ')}
  `);
};

exports.down = false;
