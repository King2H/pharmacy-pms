/**
 * Expenses (#127, FR-FIN-3, Phase 1 §8.7, G26, ADR-0016).
 *
 * - `expense_category`: what the pharmacy spends on, as editable data in both languages (rent, salaries, ...).
 *   Switched off, never deleted. `search_text` (here and on `expense`: payee, number, reference) finds by keyword.
 * - `expense`: a running cost paid (`EXP` number): its date, category, payee, amount with the VAT on the payee's
 *   invoice, how it was paid and the reference of every payment but cash. Recorded once; the only change it allows is
 *   being voided, with a reason. The management P&L (FR-FIN-6) reads it.
 * - Cash from the counter drawer: an expense paid from an open shift's drawer takes its cash out of that shift
 *   (`cash_movement` kind `expense`), so the shift's expected cash and the day close include it; voided while the shift
 *   is open, the cash comes back (`expense_void`). Cash paid from the safe has no shift.
 * - Payment references: an expense's reference joins the register of #122, in the same scope as supplier payments,
 *   renamed `paid:<method>`: a cheque or transfer pays one creditor once.
 * - Attachments (ADR-0017) may be kept with an expense: a photo or scan of the receipt.
 */

/** The permission this migration adds and the default roles it is granted to (the test reset reads it). */
const seed = {
  PERMISSIONS: [['expenses.record', 'Record a cash expense paid from their own shift drawer']],
  GRANTS: { owner: ['expenses.record'], cashier: ['expenses.record'], pharmacist: ['expenses.record'] },
};
exports.seed = seed;

/** The starter categories, as configuration (code, English, Amharic). */
const CATEGORIES = [
  ['RENT', 'Rent', 'የቤት ኪራይ'],
  ['SALARIES', 'Salaries and wages', 'ደመወዝ'],
  ['UTILITIES', 'Electricity, water and internet', 'መብራት፣ ውሃና ኢንተርኔት'],
  ['TRANSPORT', 'Transport', 'ትራንስፖርት'],
  ['MAINTENANCE', 'Repairs and maintenance', 'ጥገና'],
  ['LICENCES', 'Licences and fees', 'ፈቃድና ክፍያዎች'],
  ['OTHER', 'Other', 'ሌላ'],
];
exports.CATEGORIES = CATEGORIES;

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
    CREATE TABLE expense_category (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{1,20}$'),
      name_en text NOT NULL CHECK (btrim(name_en) <> '' AND length(name_en) <= 80),
      name_am text CHECK (btrim(name_am) <> '' AND length(name_am) <= 80),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (pms_search_key(name_en || ' ' || coalesce(name_am, '') || ' ' || code)) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX expense_category_code_key ON expense_category (code);
    CREATE UNIQUE INDEX expense_category_name_key ON expense_category (lower(name_en));
    CREATE TRIGGER expense_category_updated_at BEFORE UPDATE ON expense_category
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION expense_category_keeps_code() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.code <> OLD.code THEN
        RAISE EXCEPTION 'An expense category keeps its code' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER expense_category_keeps_code BEFORE UPDATE ON expense_category
      FOR EACH ROW EXECUTE FUNCTION expense_category_keeps_code();
    REVOKE DELETE ON expense_category FROM pms_app;
    INSERT INTO expense_category (code, name_en, name_am) VALUES
      ${CATEGORIES.map(([code, en, am]) => `('${code}', '${en}', '${am}')`).join(',\n      ')};

    CREATE TABLE expense (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      expense_date date NOT NULL,
      category_id uuid NOT NULL REFERENCES expense_category (id),
      payee text NOT NULL CHECK (btrim(payee) <> '' AND length(payee) <= 120),
      description text CHECK (btrim(description) <> '' AND length(description) <= 500),
      amount numeric(16, 2) NOT NULL CHECK (amount > 0),
      vat_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (vat_amount >= 0 AND vat_amount < amount),
      method text NOT NULL CHECK (method IN ('cash', 'bank_transfer', 'cheque', 'mobile_money')),
      reference text CHECK (btrim(reference) <> '' AND length(reference) <= 80),
      shift_id uuid REFERENCES shift (id),
      status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      void_reason text CHECK (btrim(void_reason) <> '' AND length(void_reason) <= 500),
      voided_by uuid REFERENCES app_user (id),
      voided_at timestamptz,
      search_text text GENERATED ALWAYS AS (
        pms_search_key(payee || ' ' || number || ' ' || coalesce(reference, ''))) STORED,
      created_by uuid NOT NULL REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT expense_reference CHECK ((method = 'cash') = (reference IS NULL)),
      CONSTRAINT expense_drawer_cash CHECK (shift_id IS NULL OR method = 'cash'),
      CONSTRAINT expense_voided CHECK (
        (status = 'voided') = (void_reason IS NOT NULL AND voided_at IS NOT NULL AND voided_by IS NOT NULL))
    );
    COMMENT ON COLUMN expense.amount IS 'What was paid, VAT included.';
    COMMENT ON COLUMN expense.vat_amount IS 'The VAT on the payee''s invoice, as printed on it (0 if none).';
    COMMENT ON COLUMN expense.shift_id IS 'The shift whose drawer paid it in cash; null when paid otherwise.';
    CREATE INDEX expense_branch_date_idx ON expense (branch_id, expense_date DESC, created_at DESC);
    CREATE INDEX expense_category_idx ON expense (category_id, expense_date);
    CREATE INDEX expense_search_trgm_idx ON expense USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER expense_updated_at BEFORE UPDATE ON expense FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    -- A stored generated column is not yet computed in a BEFORE trigger: leave search_text out of the comparison.
    CREATE OR REPLACE FUNCTION payable_document_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status <> 'posted' OR NEW.status <> 'voided'
        OR (to_jsonb(NEW) - ARRAY['status', 'void_reason', 'voided_by', 'voided_at', 'updated_at', 'search_text'])
          IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'void_reason', 'voided_by', 'voided_at', 'updated_at', 'search_text'])
      THEN
        RAISE EXCEPTION 'A % % is only ever voided', OLD.status, TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER expense_void_only BEFORE UPDATE ON expense
      FOR EACH ROW EXECUTE FUNCTION payable_document_void_only();
    CREATE TRIGGER expense_day_open BEFORE INSERT OR UPDATE ON expense
      FOR EACH ROW EXECUTE FUNCTION refuse_closed_day('expense_date');
    REVOKE DELETE ON expense FROM pms_app;

    ALTER TABLE cash_movement DROP CONSTRAINT cash_movement_kind_check;
    ALTER TABLE cash_movement ADD CONSTRAINT cash_movement_kind_check
      CHECK (kind IN ('pay_in', 'pay_out', 'sale', 'refund', 'expense', 'expense_void'));
    COMMENT ON COLUMN cash_movement.doc_id IS
      'The sale, refund or expense the cash came with (EXP out, EXV back in on a void); null for a pay-in or pay-out.';

    ALTER TABLE attachment DROP CONSTRAINT attachment_owner_type_check;
    ALTER TABLE attachment ADD CONSTRAINT attachment_owner_type_check
      CHECK (owner_type IN ('prescription', 'expense'));

    -- Supplier payments and expenses pay out from the same accounts: one scope per method, paid:<method>.
    ALTER TABLE payment_reference DISABLE TRIGGER payment_reference_never_changed;
    ALTER TABLE payment_reference DROP CONSTRAINT payment_reference_scope_check;
    UPDATE payment_reference SET scope = 'paid:' || substr(scope, length('supplier:') + 1)
      WHERE scope LIKE 'supplier:%';
    ALTER TABLE payment_reference ENABLE TRIGGER payment_reference_never_changed;
    ALTER TABLE payment_reference ADD CONSTRAINT payment_reference_scope_check
      CHECK (scope ~ '^(method|paid):[0-9a-z_-]+$');
    ALTER TABLE payment_reference DROP CONSTRAINT payment_reference_document_type_check;
    ALTER TABLE payment_reference ADD CONSTRAINT payment_reference_document_type_check
      CHECK (document_type IN ('sale', 'sale_return', 'supplier_payment', 'expense'));
    COMMENT ON COLUMN payment_reference.scope IS
      'Where an id is unique: method:<payment_method id> (sales and refunds) or paid:<method> (supplier payments and expenses).';
  `);
};

exports.down = false;
