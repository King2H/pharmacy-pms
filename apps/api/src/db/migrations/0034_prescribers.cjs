/**
 * Prescribers and health facilities (#110, FR-RX-2, Phase 1 §5.3 and §8.6).
 *
 * - `health_facility`: where prescriptions come from (a hospital, a health centre, a clinic). Its name is unique in
 *   its town. Never deleted, only deactivated.
 * - `prescriber`: who writes prescriptions, with their profession and, where known, their professional licence
 *   number (one licence, one prescriber). Optional here; controlled medicines will require it (R4, #112). A
 *   prescriber may name the facility they work at. Never deleted, only deactivated.
 * - Both are kept by the counter's clinical staff (`patients.manage`) and read by whoever reads patients.
 * - `search_text` finds a facility by part of its name or town, and a prescriber by part of the name or licence.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE health_facility (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
      kind text NOT NULL CHECK (kind IN ('hospital', 'health_centre', 'clinic', 'health_post', 'other')),
      town text CHECK (btrim(town) <> '' AND length(town) <= 100),
      phone text CHECK (phone ~ '^\\+?[0-9][0-9 ]{5,19}$'),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (pms_search_key(name || ' ' || coalesce(town, ''))) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX health_facility_name_key ON health_facility (lower(name), lower(coalesce(town, '')));
    CREATE INDEX health_facility_search_trgm_idx ON health_facility USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER health_facility_updated_at BEFORE UPDATE ON health_facility
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON health_facility FROM pms_app;

    CREATE TABLE prescriber (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      full_name text NOT NULL CHECK (btrim(full_name) <> '' AND length(full_name) <= 200),
      profession text NOT NULL
        CHECK (profession IN ('physician', 'health_officer', 'nurse', 'midwife', 'dentist', 'other')),
      licence_number text CHECK (btrim(licence_number) <> '' AND length(licence_number) <= 40),
      facility_id uuid REFERENCES health_facility (id),
      phone text CHECK (phone ~ '^\\+?[0-9][0-9 ]{5,19}$'),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (
        pms_search_key(full_name || ' ' || coalesce(licence_number, ''))
      ) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN prescriber.licence_number IS 'Professional licence; required on controlled prescriptions (R4).';
    CREATE UNIQUE INDEX prescriber_licence_key ON prescriber (upper(licence_number)) WHERE licence_number IS NOT NULL;
    CREATE INDEX prescriber_facility_idx ON prescriber (facility_id);
    CREATE INDEX prescriber_search_trgm_idx ON prescriber USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER prescriber_updated_at BEFORE UPDATE ON prescriber FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    REVOKE DELETE ON prescriber FROM pms_app;
  `);
};

exports.down = false;
