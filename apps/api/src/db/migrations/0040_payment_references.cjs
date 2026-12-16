/**
 * Payment references (#122, FR-FIN-2, FR-FIN-4, ADR-0016).
 *
 * Every non-cash payment carries the transaction id its provider gave it (telebirr, CBE Birr, a bank transfer, a card
 * terminal's approval code, a cheque number), and an id is never accepted twice: it is what reconciliation matches
 * against the statement, and refusing one already used is the defence against a forged or reused confirmation.
 *
 * - `payment_reference`: every reference a document took, one source of truth for sale payments, refunds and supplier
 *   payments. `scope` is where an id is unique: a counter payment method (`method:<id>`, shared by sales and refunds)
 *   or a supplier payment method (`supplier:<method>`). `reference_key` is the id compared without case or spacing.
 *   A voided document keeps its references: a void and a fresh sale cannot reuse one. A reference may be taken again
 *   only by a manager's approved override (`payments.reuse_reference`), recorded with its approval.
 *   References already in the books before this migration are entered as they were; any repeat among them is marked
 *   `existing` rather than refused.
 * - `sale_payment.payer`: who paid by that method, a name or a phone number, where the cashier was given one; the
 *   day close's reference report shows it.
 */

/** The permission this migration adds and the default roles it is granted to (the test reset reads it). */
const seed = {
  PERMISSIONS: [['payments.reuse_reference', 'Accept a payment reference already used (an override)']],
  GRANTS: { owner: ['payments.reuse_reference'] },
};
exports.seed = seed;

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
    CREATE FUNCTION payment_reference_key(reference text) RETURNS text
      LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
      RETURN upper(regexp_replace(reference, '\\s', '', 'g'));

    CREATE TABLE payment_reference (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      scope text NOT NULL CHECK (scope ~ '^(method|supplier):[0-9a-z_-]+$'),
      reference text NOT NULL CHECK (btrim(reference) <> '' AND length(reference) <= 80),
      reference_key text NOT NULL CHECK (reference_key <> '' AND reference_key = payment_reference_key(reference)),
      document_type text NOT NULL CHECK (document_type IN ('sale', 'sale_return', 'supplier_payment')),
      document_id uuid NOT NULL,
      document_number text NOT NULL,
      override text CHECK (override IN ('approved', 'existing')),
      approval_id uuid REFERENCES approval (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT payment_reference_approved CHECK ((override = 'approved') = (approval_id IS NOT NULL))
    );
    COMMENT ON TABLE payment_reference IS
      'Every payment reference a sale, refund or supplier payment took: an id is taken once per scope.';
    COMMENT ON COLUMN payment_reference.scope IS
      'Where an id is unique: method:<payment_method id> (sales and refunds) or supplier:<method> (supplier payments).';
    COMMENT ON COLUMN payment_reference.reference_key IS 'The reference without case or spacing, as it is compared.';
    COMMENT ON COLUMN payment_reference.override IS
      'approved: taken again with a manager''s approval; existing: a repeat already in the books before #122.';
    CREATE UNIQUE INDEX payment_reference_once ON payment_reference (scope, reference_key) WHERE override IS NULL;
    CREATE INDEX payment_reference_key_idx ON payment_reference (scope, reference_key);
    CREATE INDEX payment_reference_document ON payment_reference (document_type, document_id);

    INSERT INTO payment_reference
      (scope, reference, reference_key, document_type, document_id, document_number, override, created_at)
    SELECT scope, reference, payment_reference_key(reference), document_type, document_id, document_number,
      CASE WHEN row_number() OVER (PARTITION BY scope, payment_reference_key(reference) ORDER BY created_at, document_id) > 1
        THEN 'existing' END,
      created_at
    FROM (
      SELECT 'method:' || p.payment_method_id AS scope, p.reference, 'sale' AS document_type, s.id AS document_id,
        s.number AS document_number, s.created_at
      FROM sale_payment p JOIN sale s ON s.id = p.sale_id
      WHERE p.reference IS NOT NULL
      UNION ALL
      SELECT 'method:' || r.refund_method_id, r.refund_reference, 'sale_return', r.id, r.number, r.created_at
      FROM sale_return r
      WHERE r.refund_reference IS NOT NULL
      UNION ALL
      SELECT 'supplier:' || sp.method, sp.reference, 'supplier_payment', sp.id, sp.number, sp.created_at
      FROM supplier_payment sp
      WHERE sp.reference IS NOT NULL AND btrim(sp.reference) <> ''
    ) earlier;

    CREATE TRIGGER payment_reference_never_changed BEFORE UPDATE OR DELETE ON payment_reference
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON payment_reference FROM pms_app;

    ALTER TABLE sale_payment ADD COLUMN payer text CHECK (btrim(payer) <> '' AND length(payer) <= 60);
    COMMENT ON COLUMN sale_payment.payer IS 'Who paid by this method, a name or a phone number, where one was given.';
  `);
};

exports.down = false;
