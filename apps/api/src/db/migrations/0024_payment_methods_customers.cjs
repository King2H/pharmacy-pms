/**
 * Payment methods and credit customers (#85, FR-FIN-1, ADR-0007 §3): what the counter needs before it sells.
 *
 * - `payment_method` is data, not code: the counter offers the active ones in `sort_order`. `kind` says how the
 *   system treats a payment. Only `cash` goes into the drawer, and `credit` is owed by a customer. The others are
 *   money received elsewhere and need a reference (the transaction id) where `requires_reference` says so. There is
 *   one cash method and at most one credit method; cash is never switched off, since every shift counts it.
 *   Kind and code never change: documents read them. Never deleted.
 * - `customer` is an institution buying on credit (a clinic, an NGO, a company). Its balance is never stored: it
 *   is what its credit sales, returns and payments add up to (ADR-0016). The credit limit caps it. Never deleted,
 *   only deactivated; `search_text` finds a customer by part of its name, code, TIN or phone.
 */

/** The methods every installation starts with (the test reset restores them). */
const seed = [
  { code: 'CASH', nameEn: 'Cash', nameAm: 'ጥሬ ገንዘብ', kind: 'cash', requiresReference: false, sortOrder: 10 },
  {
    code: 'TELEBIRR',
    nameEn: 'telebirr',
    nameAm: 'ቴሌብር',
    kind: 'mobile_money',
    requiresReference: true,
    sortOrder: 20,
  },
  {
    code: 'CBE-BIRR',
    nameEn: 'CBE Birr',
    nameAm: 'ሲቢኢ ብር',
    kind: 'mobile_money',
    requiresReference: true,
    sortOrder: 30,
  },
  {
    code: 'BANK',
    nameEn: 'Bank transfer',
    nameAm: 'የባንክ ዝውውር',
    kind: 'bank_transfer',
    requiresReference: true,
    sortOrder: 40,
  },
  { code: 'CREDIT', nameEn: 'Customer credit', nameAm: 'ዱቤ', kind: 'credit', requiresReference: false, sortOrder: 90 },
];
exports.seed = seed;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE payment_method (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,19}$'),
      name_en text NOT NULL CHECK (btrim(name_en) <> '' AND length(name_en) <= 60),
      name_am text CHECK (btrim(name_am) <> '' AND length(name_am) <= 60),
      kind text NOT NULL CHECK (kind IN ('cash', 'mobile_money', 'bank_transfer', 'card', 'credit')),
      requires_reference boolean NOT NULL DEFAULT false,
      sort_order integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 999),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (pms_search_key(name_en || ' ' || coalesce(name_am, '') || ' ' || code)) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT payment_method_no_reference CHECK (kind NOT IN ('cash', 'credit') OR NOT requires_reference),
      CONSTRAINT payment_method_cash_active CHECK (kind <> 'cash' OR is_active)
    );
    CREATE UNIQUE INDEX payment_method_one_cash_or_credit ON payment_method (kind) WHERE kind IN ('cash', 'credit');
    CREATE UNIQUE INDEX payment_method_name_key ON payment_method (lower(name_en));
    CREATE TRIGGER payment_method_updated_at BEFORE UPDATE ON payment_method
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION payment_method_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.code, NEW.kind) IS DISTINCT FROM (OLD.code, OLD.kind) THEN
        RAISE EXCEPTION 'A payment method keeps its code and kind' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER payment_method_fixed BEFORE UPDATE ON payment_method
      FOR EACH ROW EXECUTE FUNCTION payment_method_fixed();
    REVOKE DELETE ON payment_method FROM pms_app;

    ${seed.map((m) => `INSERT INTO payment_method (code, name_en, name_am, kind, requires_reference, sort_order) VALUES ('${m.code}', '${m.nameEn}', '${m.nameAm}', '${m.kind}', ${m.requiresReference}, ${m.sortOrder});`).join('\n    ')}

    CREATE SEQUENCE customer_code_seq;
    GRANT USAGE ON SEQUENCE customer_code_seq TO pms_app;

    CREATE TABLE customer (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
      name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
      tin text UNIQUE CHECK (tin ~ '^[0-9]{10}$'),
      contact_name text CHECK (btrim(contact_name) <> '' AND length(contact_name) <= 120),
      phone text CHECK (phone ~ '^\\+?[0-9][0-9 ]{5,19}$'),
      address text CHECK (btrim(address) <> '' AND length(address) <= 500),
      credit_limit numeric(16, 2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
      notes text CHECK (length(notes) <= 2000),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (
        pms_search_key(name || ' ' || code || ' ' || coalesce(tin, '') || ' ' || coalesce(phone, ''))
      ) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN customer.credit_limit IS 'Most the customer may owe; what it owes is derived from its documents.';
    CREATE UNIQUE INDEX customer_name_key ON customer (lower(name));
    CREATE INDEX customer_search_trgm_idx ON customer USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER customer_updated_at BEFORE UPDATE ON customer FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON customer FROM pms_app;
  `);
};

exports.down = false;
