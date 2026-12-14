/**
 * Credit sales (#93, FR-POS-9, Phase 1 §5.6 and §8.5, ADR-0007 §3, ADR-0016).
 *
 * - `sale.customer_id`: the credit customer a sale was made to. A sale with a credit payment has one (checked at
 *   commit); a sale paid otherwise may name one too.
 * - A return of a sale made to a customer may refund to its account, with the credit method (checked at commit).
 * - `customer_credit_entry`: every document that moves what a customer owes, one row each: a credit sale charges its
 *   credit payment, its void takes that back, and a return refunded to credit takes back its total. A customer's
 *   balance is the sum of its entries, and its statement lists them: the one definition both read, never stored.
 *   Payments received come with receivables (M6) as entries of their own.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE sale ADD COLUMN customer_id uuid REFERENCES customer (id);
    COMMENT ON COLUMN sale.customer_id IS 'The credit customer the sale was made to; required with a credit payment.';
    CREATE INDEX sale_customer_idx ON sale (customer_id) WHERE customer_id IS NOT NULL;

    CREATE FUNCTION sale_credit_has_customer() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.customer_id IS NULL AND EXISTS (
        SELECT 1 FROM sale_payment p JOIN payment_method m ON m.id = p.payment_method_id
        WHERE p.sale_id = NEW.id AND m.kind = 'credit'
      ) THEN
        RAISE EXCEPTION 'Sale %: a credit payment needs the customer', NEW.number USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_credit_has_customer AFTER INSERT ON sale
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_credit_has_customer();

    CREATE FUNCTION sale_return_credit_has_customer() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (SELECT kind FROM payment_method WHERE id = NEW.refund_method_id) = 'credit'
         AND (SELECT customer_id FROM sale WHERE id = NEW.sale_id) IS NULL THEN
        RAISE EXCEPTION 'Return %: only a sale to a customer is refunded to credit', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_return_credit_has_customer AFTER INSERT ON sale_return
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_return_credit_has_customer();

    CREATE VIEW customer_credit_entry WITH (security_invoker = true) AS
      SELECT s.customer_id, 'sale'::text AS entry_type, s.id AS doc_id, s.number, s.number AS sale_number,
             s.branch_id, s.business_date, s.created_at, p.amount
      FROM sale s
      JOIN sale_payment p ON p.sale_id = s.id
      JOIN payment_method m ON m.id = p.payment_method_id AND m.kind = 'credit'
      UNION ALL
      SELECT s.customer_id, 'void', v.sale_id, v.number, s.number, v.branch_id, v.business_date, v.created_at, -p.amount
      FROM sale_void v
      JOIN sale s ON s.id = v.sale_id
      JOIN sale_payment p ON p.sale_id = s.id
      JOIN payment_method m ON m.id = p.payment_method_id AND m.kind = 'credit'
      UNION ALL
      SELECT s.customer_id, 'return', r.id, r.number, s.number, r.branch_id, r.business_date, r.created_at, -r.total
      FROM sale_return r
      JOIN sale s ON s.id = r.sale_id
      JOIN payment_method m ON m.id = r.refund_method_id AND m.kind = 'credit';
    COMMENT ON VIEW customer_credit_entry IS
      'What moves a customer''s balance: + a credit sale, − its void or a return refunded to credit (ADR-0016).';
    GRANT SELECT ON customer_credit_entry TO pms_app;
  `);
};

exports.down = false;
