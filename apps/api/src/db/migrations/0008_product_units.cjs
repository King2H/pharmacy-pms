/**
 * Product units and barcodes (#39, FR-PRD-3, FR-PRD-4, ADR-0004).
 *
 * - A product's base unit (factor 1) is the smallest unit it is dispensed in; each pack unit holds a fixed
 *   whole number of base units. No two units of a product hold the same number. A unit's factor never
 *   changes once created (stock is counted in base units through it); units are deactivated, never deleted,
 *   and the base unit stays active.
 * - Barcodes belong to a unit and are unique across the catalogue. A wrong barcode may be removed: sales and
 *   stock refer to the unit, never to the barcode.
 * - Internal barcodes are EAN-13 in the GS1 in-store range (prefix 20), numbered from
 *   `internal_barcode_seq`; the check digit is computed by the API.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE product_unit (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_id uuid NOT NULL REFERENCES product (id),
      name_en text NOT NULL CHECK (btrim(name_en) <> '' AND length(name_en) <= 40),
      name_am text CHECK (btrim(name_am) <> '' AND length(name_am) <= 40),
      factor integer NOT NULL CHECK (factor >= 1),
      is_sellable boolean NOT NULL DEFAULT true,
      is_purchasable boolean NOT NULL DEFAULT true,
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (product_id, factor),
      CONSTRAINT product_unit_base_active CHECK (factor <> 1 OR is_active)
    );
    CREATE TRIGGER product_unit_updated_at BEFORE UPDATE ON product_unit
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON product_unit FROM pms_app;

    -- The factor and the product of a unit are fixed: stock already counted through it would change meaning.
    CREATE FUNCTION product_unit_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.factor <> OLD.factor OR NEW.product_id <> OLD.product_id THEN
        RAISE EXCEPTION 'A unit''s product and factor cannot change' USING ERRCODE = 'check_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER product_unit_fixed BEFORE UPDATE ON product_unit
      FOR EACH ROW EXECUTE FUNCTION product_unit_fixed();

    CREATE TABLE product_barcode (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      barcode text NOT NULL UNIQUE CHECK (barcode ~ '^[\\x21-\\x7E]{4,48}$'),
      source text NOT NULL CHECK (source IN ('manufacturer', 'internal')),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX product_barcode_unit_idx ON product_barcode (product_unit_id);

    CREATE SEQUENCE internal_barcode_seq;
  `);
};

exports.down = false;
