/**
 * Generics and products (#38, FR-PRD-1, FR-PRD-2, FR-PRD-8).
 *
 * - A generic is the medicine by its INN name; products are the brands sold, each linked to at most one generic
 *   (supplies, devices and cosmetics have none).
 * - A product's attributes point at the reference lists of migration 0006. Units, barcodes, prices and stock
 *   levels come with #39 and #40.
 * - Neither is ever deleted: products are deactivated (FR-PRD-8), and the API's role has no DELETE.
 * - The internal code is given, or taken from `product_code_seq` (P000001, P000002, …).
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE generic (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      inn_name text NOT NULL CHECK (btrim(inn_name) <> '' AND length(inn_name) <= 200),
      atc_code text CHECK (atc_code ~ '^[A-Z][0-9]{2}([A-Z]([A-Z]([0-9]{2})?)?)?$'),
      notes text CHECK (length(notes) <= 2000),
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX generic_inn_name_key ON generic (lower(inn_name));
    CREATE TRIGGER generic_updated_at BEFORE UPDATE ON generic FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON generic FROM pms_app;

    CREATE SEQUENCE product_code_seq;
    GRANT USAGE ON SEQUENCE product_code_seq TO pms_app;

    CREATE TABLE product (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      internal_code text NOT NULL UNIQUE CHECK (internal_code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
      brand_name text NOT NULL CHECK (btrim(brand_name) <> '' AND length(brand_name) <= 200),
      generic_id uuid REFERENCES generic (id),
      -- A single strength (500 mg) as value and unit, or a combination product's strengths as text.
      strength_value numeric(14, 4) CHECK (strength_value > 0),
      strength_unit text CHECK (strength_unit IN
        ('mcg', 'mg', 'g', 'IU', 'mL', '%', 'mg/mL', 'mg/5mL', 'mcg/mL', 'IU/mL', 'mcg/dose', 'mmol')),
      strength_text text CHECK (btrim(strength_text) <> '' AND length(strength_text) <= 200),
      dosage_form_id uuid REFERENCES dosage_form (id),
      route_id uuid REFERENCES administration_route (id),
      category_id uuid NOT NULL REFERENCES product_category (id),
      therapeutic_class_id uuid REFERENCES therapeutic_class (id),
      manufacturer_id uuid REFERENCES manufacturer (id),
      country_id uuid REFERENCES country (id),
      storage_condition_id uuid REFERENCES storage_condition (id),
      product_class text NOT NULL CHECK (product_class IN ('otc', 'rx', 'controlled')),
      controlled_schedule text CHECK (controlled_schedule IN ('narcotic', 'psychotropic', 'precursor')),
      tax_category text NOT NULL DEFAULT 'standard' CHECK (tax_category IN ('standard', 'exempt', 'zero_rated')),
      efda_reg_no text CHECK (btrim(efda_reg_no) <> '' AND length(efda_reg_no) <= 60),
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT product_strength CHECK (
        (strength_value IS NULL) = (strength_unit IS NULL)
        AND NOT (strength_value IS NOT NULL AND strength_text IS NOT NULL)
      ),
      CONSTRAINT product_controlled_schedule CHECK ((product_class = 'controlled') = (controlled_schedule IS NOT NULL))
    );
    CREATE INDEX product_generic_id_idx ON product (generic_id);
    CREATE INDEX product_category_id_idx ON product (category_id);
    CREATE INDEX product_brand_name_idx ON product (lower(brand_name));
    CREATE TRIGGER product_updated_at BEFORE UPDATE ON product FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON product FROM pms_app;
  `);
};

exports.down = false;
