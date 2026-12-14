/**
 * Patients (#109, FR-RX-1, Phase 1 §2.2 G20 and §8.6).
 *
 * - `patient`: who a prescription is for. G20: many patients have no ID or phone, so only the name, sex and date of
 *   birth are required. A patient who knows only their age gets a date of birth worked out from it, marked as an
 *   estimate, so the age stays right in later years. The ID document (type and number, together) is optional here;
 *   controlled medicines will require it (R4).
 * - Patients belong to the pharmacy, not a branch: any branch may dispense to them. Numbered P000001, P000002, …
 *   Never deleted, only deactivated (prescriptions and sales will refer to them; R9 retention).
 * - `search_text` finds a patient by part of the name, number, phone or ID number.
 * - `patients.manage`: registering and correcting patients is its own permission. `patients.view` lets an auditor
 *   read them; the counter's clinical staff (pharmacist, druggist) and the owner also register them. The default
 *   roles of those codes get it; a cashier does not see patient records.
 */

/** The permission this migration adds and the default roles it is granted to (the test reset reads it). */
const seed = {
  PERMISSIONS: [['patients.manage', 'Register and correct patient records']],
  GRANTS: { owner: ['patients.manage'], pharmacist: ['patients.manage'], technician: ['patients.manage'] },
};
exports.seed = seed;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE SEQUENCE patient_code_seq;
    GRANT USAGE ON SEQUENCE patient_code_seq TO pms_app;

    CREATE TABLE patient (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^P[0-9]{6,}$'),
      full_name text NOT NULL CHECK (btrim(full_name) <> '' AND length(full_name) <= 200),
      sex text NOT NULL CHECK (sex IN ('female', 'male')),
      birth_date date NOT NULL CHECK (birth_date >= DATE '1900-01-01'),
      birth_date_estimated boolean NOT NULL DEFAULT false,
      phone text CHECK (phone ~ '^\\+?[0-9][0-9 ]{5,19}$'),
      id_type text CHECK (id_type IN ('kebele_id', 'national_id', 'passport', 'driving_licence', 'other')),
      id_number text CHECK (btrim(id_number) <> '' AND length(id_number) <= 40),
      address text CHECK (btrim(address) <> '' AND length(address) <= 500),
      allergies text CHECK (btrim(allergies) <> '' AND length(allergies) <= 1000),
      notes text CHECK (length(notes) <= 2000),
      is_active boolean NOT NULL DEFAULT true,
      search_text text GENERATED ALWAYS AS (
        pms_search_key(full_name || ' ' || code || ' ' || coalesce(phone, '') || ' ' || coalesce(id_number, ''))
      ) STORED,
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT patient_id_document CHECK ((id_type IS NULL) = (id_number IS NULL))
    );
    COMMENT ON COLUMN patient.birth_date_estimated IS 'Worked out from the age the patient gave, not a known date.';
    CREATE UNIQUE INDEX patient_id_document_key ON patient (id_type, upper(id_number)) WHERE id_number IS NOT NULL;
    CREATE INDEX patient_search_trgm_idx ON patient USING gin (search_text gin_trgm_ops);
    CREATE TRIGGER patient_updated_at BEFORE UPDATE ON patient FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION patient_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.code IS DISTINCT FROM OLD.code THEN
        RAISE EXCEPTION 'A patient keeps its number' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER patient_fixed BEFORE UPDATE ON patient FOR EACH ROW EXECUTE FUNCTION patient_fixed();
    REVOKE DELETE ON patient FROM pms_app;
  `);
  for (const [code, description] of seed.PERMISSIONS) {
    pgm.sql(`INSERT INTO permission (code, description) VALUES ('${code}', '${description}')`);
  }
  for (const [role, codes] of Object.entries(seed.GRANTS)) {
    pgm.sql(`
      INSERT INTO role_permission (role_id, permission_code)
      SELECT r.id, p.code FROM role r, unnest(ARRAY[${codes.map((c) => `'${c}'`).join(', ')}]) AS p(code)
      WHERE r.code = '${role}'`);
  }
};

exports.down = false;
