/**
 * Customer payments and receivables (#128, FR-FIN-4, ADR-0016).
 *
 * - `customer.payment_terms_days`: how many days after a credit sale the customer pays; the receivables report ages
 *   what is owed from the due date it gives.
 * - `customer_payment`: money a credit customer pays back, a numbered branch document (CPY). It is paid by one of
 *   the counter's payment methods, so a mobile money, bank or cheque reference joins the same register as the
 *   counter's (#122, `method:<id>`). Cash taken at the counter goes into the cashier's open shift (`cash_movement`
 *   kind `customer_payment`); voided while that shift is open, it comes out again (`customer_payment_void`).
 *   A payment is voided with a reason, never changed or deleted; `void_date` is the business day of the void.
 * - `customer_payment_allocation`: what a payment settles of one credit sale. Allocations are only added: a payment
 *   may keep part of its amount on account and be allocated later. A voided payment's allocations stop counting,
 *   and so do allocations to a sale since voided: that money is back on account.
 * - `customer_credit_entry` gains payments (−) and their voids (+), and the sale each entry belongs to: a
 *   customer's balance and statement stay the one definition.
 * - `payment_method.kind` gains `cheque`, and a Cheque method is seeded: institutions pay by cheque.
 */

/** The method this migration adds to the seed of 0024 (the test reset restores it). */
const METHODS = [
  { code: 'CHEQUE', nameEn: 'Cheque', nameAm: 'ቼክ', kind: 'cheque', requiresReference: true, sortOrder: 50 },
];
exports.METHODS = METHODS;

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE customer ADD COLUMN payment_terms_days integer NOT NULL DEFAULT 30
      CHECK (payment_terms_days BETWEEN 0 AND 365);
    COMMENT ON COLUMN customer.payment_terms_days IS 'Days after a credit sale its payment is due (0: on the day).';

    ALTER TABLE payment_method DROP CONSTRAINT payment_method_kind_check;
    ALTER TABLE payment_method ADD CONSTRAINT payment_method_kind_check
      CHECK (kind IN ('cash', 'mobile_money', 'bank_transfer', 'card', 'cheque', 'credit'));
    ${METHODS.map(
      (m) => `INSERT INTO payment_method (code, name_en, name_am, kind, requires_reference, sort_order)
      VALUES ('${m.code}', '${m.nameEn}', '${m.nameAm}', '${m.kind}', ${m.requiresReference}, ${m.sortOrder})
      ON CONFLICT (code) DO NOTHING;`,
    ).join('\n    ')}

    CREATE TABLE customer_payment (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      customer_id uuid NOT NULL REFERENCES customer (id),
      payment_date date NOT NULL,
      payment_method_id uuid NOT NULL REFERENCES payment_method (id),
      reference text CHECK (btrim(reference) <> '' AND length(reference) <= 80),
      payer text CHECK (btrim(payer) <> '' AND length(payer) <= 120),
      notes text CHECK (btrim(notes) <> '' AND length(notes) <= 2000),
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      shift_id uuid REFERENCES shift (id),
      status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      void_reason text CHECK (btrim(void_reason) <> '' AND length(void_reason) <= 500),
      void_date date,
      voided_by uuid REFERENCES app_user (id),
      voided_at timestamptz,
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT customer_payment_voided CHECK ((status = 'voided') = (
        void_reason IS NOT NULL AND void_date IS NOT NULL AND voided_at IS NOT NULL AND voided_by IS NOT NULL)),
      CONSTRAINT customer_payment_void_date CHECK (void_date >= payment_date)
    );
    COMMENT ON COLUMN customer_payment.shift_id IS 'The open shift it was taken in at the counter; null when taken elsewhere.';
    COMMENT ON COLUMN customer_payment.payer IS 'Who handed the payment over, a name or a phone number, where given.';
    COMMENT ON COLUMN customer_payment.void_date IS 'The business day of the void: the statement shows the payment back then.';
    CREATE INDEX customer_payment_branch_date_idx ON customer_payment (branch_id, payment_date DESC, created_at DESC);
    CREATE INDEX customer_payment_customer_idx ON customer_payment (customer_id, payment_date);
    CREATE TRIGGER customer_payment_updated_at BEFORE UPDATE ON customer_payment
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION customer_payment_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'posted' OR NEW.status <> 'voided'
        OR (to_jsonb(NEW) - ARRAY['status', 'void_reason', 'void_date', 'voided_by', 'voided_at', 'updated_at'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'void_reason', 'void_date', 'voided_by', 'voided_at', 'updated_at'])
      THEN
        RAISE EXCEPTION 'A % customer payment is only ever voided', OLD.status USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER customer_payment_void_only BEFORE UPDATE ON customer_payment
      FOR EACH ROW EXECUTE FUNCTION customer_payment_void_only();
    CREATE TRIGGER customer_payment_day_open BEFORE INSERT OR UPDATE ON customer_payment
      FOR EACH ROW EXECUTE FUNCTION refuse_closed_day('payment_date');
    CREATE TRIGGER customer_payment_void_day_open BEFORE UPDATE ON customer_payment
      FOR EACH ROW EXECUTE FUNCTION refuse_closed_day('void_date');
    REVOKE DELETE ON customer_payment FROM pms_app;

    CREATE TABLE customer_payment_allocation (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      customer_payment_id uuid NOT NULL REFERENCES customer_payment (id),
      sale_id uuid NOT NULL REFERENCES sale (id),
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON TABLE customer_payment_allocation IS
      'What a payment settles of one credit sale; only added, and not counted once the payment or the sale is voided.';
    CREATE INDEX customer_payment_allocation_payment_idx ON customer_payment_allocation (customer_payment_id);
    CREATE INDEX customer_payment_allocation_sale_idx ON customer_payment_allocation (sale_id);
    CREATE TRIGGER customer_payment_allocation_never_changed BEFORE UPDATE OR DELETE ON customer_payment_allocation
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON customer_payment_allocation FROM pms_app;

    DROP VIEW customer_credit_entry;
    CREATE VIEW customer_credit_entry WITH (security_invoker = true) AS
      SELECT s.customer_id, 'sale'::text AS entry_type, s.id AS doc_id, s.number, s.id AS sale_id,
             s.number AS sale_number, s.branch_id, s.business_date, s.created_at, p.amount
      FROM sale s
      JOIN sale_payment p ON p.sale_id = s.id
      JOIN payment_method m ON m.id = p.payment_method_id AND m.kind = 'credit'
      UNION ALL
      SELECT s.customer_id, 'void', v.sale_id, v.number, s.id, s.number, v.branch_id, v.business_date, v.created_at,
             -p.amount
      FROM sale_void v
      JOIN sale s ON s.id = v.sale_id
      JOIN sale_payment p ON p.sale_id = s.id
      JOIN payment_method m ON m.id = p.payment_method_id AND m.kind = 'credit'
      UNION ALL
      SELECT s.customer_id, 'return', r.id, r.number, s.id, s.number, r.branch_id, r.business_date, r.created_at,
             -r.total
      FROM sale_return r
      JOIN sale s ON s.id = r.sale_id
      JOIN payment_method m ON m.id = r.refund_method_id AND m.kind = 'credit'
      UNION ALL
      SELECT c.customer_id, 'payment', c.id, c.number, NULL, NULL, c.branch_id, c.payment_date, c.created_at, -c.amount
      FROM customer_payment c
      UNION ALL
      SELECT c.customer_id, 'payment_void', c.id, c.number, NULL, NULL, c.branch_id, c.void_date, c.voided_at, c.amount
      FROM customer_payment c
      WHERE c.status = 'voided';
    COMMENT ON VIEW customer_credit_entry IS
      'What moves a customer''s balance: + a credit sale or a voided payment, − its void, a return refunded to credit or a payment (ADR-0016).';
    GRANT SELECT ON customer_credit_entry TO pms_app;

    ALTER TABLE cash_movement DROP CONSTRAINT cash_movement_kind_check;
    ALTER TABLE cash_movement ADD CONSTRAINT cash_movement_kind_check CHECK (kind IN (
      'pay_in', 'pay_out', 'sale', 'refund', 'expense', 'expense_void', 'customer_payment', 'customer_payment_void'));
    COMMENT ON COLUMN cash_movement.doc_id IS
      'The sale, refund, expense or customer payment the cash came with (EXV, CPV: its void); null for a pay-in or pay-out.';

    ALTER TABLE payment_reference DROP CONSTRAINT payment_reference_document_type_check;
    ALTER TABLE payment_reference ADD CONSTRAINT payment_reference_document_type_check
      CHECK (document_type IN ('sale', 'sale_return', 'supplier_payment', 'expense', 'customer_payment'));
  `);
};

exports.down = false;
