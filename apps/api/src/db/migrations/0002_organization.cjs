/**
 * Organization, branches, locations, settings and document numbering (#17, ADR-0003).
 *
 * - One organization per installation (the `singleton` column). Multi-branch is designed in: everything a
 *   branch owns carries `branch_id`.
 * - Keys are UUIDv7 (`uuidv7()`, PostgreSQL 18): time-ordered and globally unique, for sync later.
 * - `created_by`/`updated_by` arrive with users (#18).
 * - Organization, branches, locations and counters are never deleted: they are deactivated. The API's role
 *   has no DELETE on them. A deleted counter would restart a number series.
 * - `document_sequence` only ever moves forward one step at a time (trigger), so numbers are gapless.
 *   A number is taken inside the transaction that posts the document: a rollback gives the number back.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.updated_at := now();
      RETURN NEW;
    END
    $$;

    CREATE TABLE organization (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
      name_en text NOT NULL CHECK (btrim(name_en) <> ''),
      name_am text NOT NULL CHECK (btrim(name_am) <> ''),
      tin text CHECK (tin ~ '^[0-9]{10}$'),
      vat_registered boolean NOT NULL DEFAULT false,
      licence_no text CHECK (btrim(licence_no) <> ''),
      licence_type text NOT NULL CHECK (licence_type IN ('pharmacy', 'drug_store', 'rural_drug_vendor')),
      licence_expiry date,
      phone text,
      address text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT organization_vat_needs_tin CHECK (NOT vat_registered OR tin IS NOT NULL)
    );

    CREATE TABLE branch (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{2,6}$'),
      name_en text NOT NULL CHECK (btrim(name_en) <> ''),
      name_am text NOT NULL CHECK (btrim(name_am) <> ''),
      phone text,
      address text,
      time_zone text NOT NULL DEFAULT 'Africa/Addis_Ababa',
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE location (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      name_en text NOT NULL CHECK (btrim(name_en) <> ''),
      name_am text NOT NULL CHECK (btrim(name_am) <> ''),
      kind text NOT NULL CHECK (kind IN ('sellable', 'store', 'quarantine')),
      is_default boolean NOT NULL DEFAULT false,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT location_name_unique UNIQUE (branch_id, name_en),
      CONSTRAINT location_default_is_active CHECK (NOT is_default OR is_active)
    );
    -- Where stock goes when a document names no location: one default of each kind per branch.
    CREATE UNIQUE INDEX location_one_default_per_kind ON location (branch_id, kind) WHERE is_default;

    -- A row with branch_id NULL is the organization's value; a row with a branch overrides it there.
    -- Values are checked by the key's zod schema (packages/shared settings registry) before they are written.
    CREATE TABLE setting (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$'),
      branch_id uuid REFERENCES branch (id),
      value jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT setting_one_per_scope UNIQUE NULLS NOT DISTINCT (key, branch_id)
    );

    CREATE TABLE document_sequence (
      branch_id uuid NOT NULL REFERENCES branch (id),
      doc_type text NOT NULL CHECK (doc_type ~ '^[A-Z]{2,4}$'),
      year integer NOT NULL CHECK (year BETWEEN 2000 AND 9999),
      -- The number the next document of this type gets.
      next_value integer NOT NULL CHECK (next_value >= 1),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (branch_id, doc_type, year)
    );

    CREATE FUNCTION document_sequence_forward_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.branch_id <> OLD.branch_id OR NEW.doc_type <> OLD.doc_type OR NEW.year <> OLD.year
         OR NEW.next_value <> OLD.next_value + 1 THEN
        RAISE EXCEPTION 'A document number series only moves forward one number at a time'
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END
    $$;
    CREATE TRIGGER document_sequence_forward_only BEFORE UPDATE ON document_sequence
      FOR EACH ROW EXECUTE FUNCTION document_sequence_forward_only();

    CREATE TRIGGER organization_updated_at BEFORE UPDATE ON organization
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER branch_updated_at BEFORE UPDATE ON branch
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER location_updated_at BEFORE UPDATE ON location
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER setting_updated_at BEFORE UPDATE ON setting
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE TRIGGER document_sequence_updated_at BEFORE UPDATE ON document_sequence
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    REVOKE DELETE ON organization, branch, location, document_sequence FROM pms_app;
  `);
};

exports.down = false;
