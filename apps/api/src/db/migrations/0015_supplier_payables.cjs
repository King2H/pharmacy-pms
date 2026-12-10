/**
 * Supplier payables (#54, FR-PUR-4, G25, Phase 1 §8.3): what the pharmacy owes its suppliers.
 *
 * - `supplier_invoice`: one per posted goods receipt, written in the transaction that posts it. Its amount is the
 *   receipt's total plus the VAT on the supplier's invoice (`goods_receipt.invoice_tax_amount`), due after the
 *   supplier's payment terms. It never changes (trigger): what is paid or credited is in the tables below.
 * - `supplier_payment` with its allocations settles invoices. An allocation settles `amount` of an invoice, of which
 *   `withholding_amount` is withheld for the tax authority and the rest is paid to the supplier. A payment is
 *   voided, never changed or deleted; a voided payment's allocations stop counting.
 * - `supplier_credit_note` lowers one invoice (a price correction, a short or damaged delivery). Voided, never
 *   changed or deleted.
 *
 * An invoice's open balance is its amount less its allocations and credit notes that are not voided; the service
 * locks the invoice before adding to either, so it never goes below zero.
 */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE goods_receipt
      ADD COLUMN invoice_tax_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (invoice_tax_amount >= 0);
    COMMENT ON COLUMN goods_receipt.invoice_tax_amount IS 'VAT on the supplier''s invoice, as printed on it.';

    CREATE TABLE supplier_invoice (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      goods_receipt_id uuid NOT NULL UNIQUE REFERENCES goods_receipt (id),
      invoice_no text NOT NULL,
      invoice_date date NOT NULL,
      due_date date NOT NULL CHECK (due_date >= invoice_date),
      subtotal numeric(16, 2) NOT NULL CHECK (subtotal >= 0),
      tax_amount numeric(16, 2) NOT NULL CHECK (tax_amount >= 0),
      amount numeric(16, 2) NOT NULL CHECK (amount = subtotal + tax_amount),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN supplier_invoice.subtotal IS 'The goods receipt''s total, before VAT.';
    CREATE INDEX supplier_invoice_supplier_idx ON supplier_invoice (branch_id, supplier_id, due_date);
    REVOKE DELETE ON supplier_invoice FROM pms_app;
    -- Never changed, by anyone. (UPDATE stays granted only so that payments can lock an invoice row.)
    CREATE FUNCTION supplier_invoice_never_changes() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'A supplier invoice never changes' USING ERRCODE = 'restrict_violation';
    END $$;
    CREATE TRIGGER supplier_invoice_never_changes BEFORE UPDATE ON supplier_invoice
      FOR EACH ROW EXECUTE FUNCTION supplier_invoice_never_changes();

    CREATE TABLE supplier_payment (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      payment_date date NOT NULL,
      method text NOT NULL CHECK (method IN ('cash', 'bank_transfer', 'cheque', 'mobile_money')),
      reference text CHECK (length(reference) <= 60),
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      withholding_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (withholding_amount >= 0 AND withholding_amount < amount),
      withholding_rate numeric(5, 2) CHECK (withholding_rate > 0 AND withholding_rate < 100),
      notes text CHECK (length(notes) <= 2000),
      status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      void_reason text CHECK (length(void_reason) <= 500),
      voided_by uuid REFERENCES app_user (id),
      voided_at timestamptz,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT supplier_payment_voided CHECK ((status = 'voided') = (void_reason IS NOT NULL AND voided_at IS NOT NULL)),
      CONSTRAINT supplier_payment_withholding CHECK ((withholding_amount > 0) <= (withholding_rate IS NOT NULL))
    );
    COMMENT ON COLUMN supplier_payment.amount IS 'What the payment settles: paid to the supplier plus withheld.';
    COMMENT ON COLUMN supplier_payment.withholding_rate IS 'The withholding rate applied, in percent, as it was that day.';
    CREATE INDEX supplier_payment_supplier_idx ON supplier_payment (branch_id, supplier_id, payment_date DESC);
    CREATE TRIGGER supplier_payment_updated_at BEFORE UPDATE ON supplier_payment
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON supplier_payment FROM pms_app;

    CREATE TABLE supplier_payment_allocation (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      supplier_payment_id uuid NOT NULL REFERENCES supplier_payment (id),
      supplier_invoice_id uuid NOT NULL REFERENCES supplier_invoice (id),
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      withholding_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (withholding_amount >= 0 AND withholding_amount < amount),
      UNIQUE (supplier_payment_id, supplier_invoice_id)
    );
    CREATE INDEX supplier_payment_allocation_invoice_idx ON supplier_payment_allocation (supplier_invoice_id);
    REVOKE UPDATE, DELETE ON supplier_payment_allocation FROM pms_app;

    CREATE TABLE supplier_credit_note (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      supplier_id uuid NOT NULL REFERENCES supplier (id),
      supplier_invoice_id uuid NOT NULL REFERENCES supplier_invoice (id),
      supplier_reference text CHECK (length(supplier_reference) <= 40),
      note_date date NOT NULL,
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      tax_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0 AND tax_amount <= amount),
      reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
      status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      void_reason text CHECK (length(void_reason) <= 500),
      voided_by uuid REFERENCES app_user (id),
      voided_at timestamptz,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT supplier_credit_note_voided CHECK ((status = 'voided') = (void_reason IS NOT NULL AND voided_at IS NOT NULL))
    );
    COMMENT ON COLUMN supplier_credit_note.supplier_reference IS 'The supplier''s own credit note number.';
    COMMENT ON COLUMN supplier_credit_note.tax_amount IS 'The VAT part of the amount.';
    CREATE INDEX supplier_credit_note_invoice_idx ON supplier_credit_note (supplier_invoice_id);
    CREATE INDEX supplier_credit_note_supplier_idx ON supplier_credit_note (branch_id, supplier_id, note_date DESC);
    CREATE TRIGGER supplier_credit_note_updated_at BEFORE UPDATE ON supplier_credit_note
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON supplier_credit_note FROM pms_app;

    -- A payment or credit note is a record: the only change it allows is being voided, once.
    CREATE FUNCTION payable_document_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'posted' OR NEW.status <> 'voided'
        OR (to_jsonb(NEW) - ARRAY['status', 'void_reason', 'voided_by', 'voided_at', 'updated_at'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'void_reason', 'voided_by', 'voided_at', 'updated_at'])
      THEN
        RAISE EXCEPTION 'A % % is only ever voided', OLD.status, TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER supplier_payment_void_only BEFORE UPDATE ON supplier_payment
      FOR EACH ROW EXECUTE FUNCTION payable_document_void_only();
    CREATE TRIGGER supplier_credit_note_void_only BEFORE UPDATE ON supplier_credit_note
      FOR EACH ROW EXECUTE FUNCTION payable_document_void_only();
  `);
};

exports.down = false;
