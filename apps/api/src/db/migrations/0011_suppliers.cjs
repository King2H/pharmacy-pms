/**
 * Suppliers (#50, FR-PUR-1).
 *
 * - A supplier is who the pharmacy buys from: name, TIN, licence, contact, address and payment terms in days
 *   (0 is cash on delivery). Purchase orders, goods receipts and supplier invoices (M2) refer to it.
 * - Never deleted, only deactivated: documents keep pointing at it. The API's role has no DELETE.
 * - The code is given, or taken from `supplier_code_seq` (S00001, S00002, …). Name and TIN are unique (a TIN in
 *   Ethiopia is ten digits and names one taxpayer); the name in any letter case.
 * - `search_text`'s trigram index finds a supplier by part of its name, code, TIN or licence number.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE SEQUENCE supplier_code_seq;
    GRANT USAGE ON SEQUENCE supplier_code_seq TO pms_app;

    CREATE TABLE supplier (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
      name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
      tin text UNIQUE CHECK (tin ~ '^[0-9]{10}$'),
      licence_no text CHECK (btrim(licence_no) <> '' AND length(licence_no) <= 60),
      contact_name text CHECK (btrim(contact_name) <> '' AND length(contact_name) <= 120),
      phone text CHECK (phone ~ '^\\+?[0-9][0-9 ]{5,19}$'),
      email text CHECK (length(email) <= 200 AND email ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'),
      address text CHECK (btrim(address) <> '' AND length(address) <= 500),
      payment_terms_days integer NOT NULL DEFAULT 0 CHECK (payment_terms_days BETWEEN 0 AND 365),
      notes text CHECK (length(notes) <= 2000),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (
        pms_search_key(name || ' ' || code || ' ' || coalesce(tin, '') || ' ' || coalesce(licence_no, ''))
      ) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX supplier_name_key ON supplier (lower(name));
    CREATE INDEX supplier_search_trgm_idx ON supplier USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER supplier_updated_at BEFORE UPDATE ON supplier FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON supplier FROM pms_app;
  `);
};

exports.down = false;
