/**
 * Prescriptions (#111, FR-RX-3, Phase 1 §2.2 G19, §3.2 R3–R4 and §8.6).
 *
 * - `prescription`: a paper prescription as the pharmacy received it: the patient, the prescriber and their
 *   facility, the date it was written, and whether it is an ordinary or a controlled-medicine prescription. A
 *   controlled one carries the serial number of the special prescription form (R4); one serial number is used
 *   once (a cancelled entry frees it, so a mistyped prescription can be entered again).
 * - It is valid until `valid_until`: its issue date plus the validity period of its kind (settings
 *   `rx.validity_days`, `rx.controlled_validity_days`), fixed when it is entered.
 * - Numbered per branch and year like the other documents (`B01-RX-2026-000001`), but a patient's record, not a
 *   branch's: every branch reads and fills it.
 * - Its state is worked out, not stored: cancelled, dispensed (nothing left on any item), expired, partly
 *   dispensed or open. Only the cancellation is stored, with who, when and why.
 * - `prescription_item`: what was prescribed, a generic (any brand of it may be given) or a product, with the
 *   dose, frequency, duration, route and instructions as written. `quantity` is in base units (tablets,
 *   capsules, bottles); `refills` is how many more times that quantity may be given (G19), none on a
 *   controlled prescription (R4). `dispensed_quantity` counts what was given to date; the sale updates it
 *   (#112), so it never passes what the prescription allows.
 * - `attachment`: files kept with a record: here the photo or scan of the paper prescription. Kept in the
 *   database, not on disk, so the one backup holds them and the prescription they prove (ADR-0017). Never
 *   changed or deleted: a wrong photo is followed by the right one.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE prescription (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      number text NOT NULL UNIQUE,
      patient_id uuid NOT NULL REFERENCES patient (id),
      prescriber_id uuid NOT NULL REFERENCES prescriber (id),
      facility_id uuid REFERENCES health_facility (id),
      issue_date date NOT NULL,
      kind text NOT NULL CHECK (kind IN ('normal', 'controlled')),
      serial_number text CHECK (btrim(serial_number) <> '' AND length(serial_number) <= 40),
      valid_until date NOT NULL,
      notes text CHECK (length(notes) <= 1000),
      cancelled_at timestamptz,
      cancelled_by uuid REFERENCES app_user (id),
      cancel_reason text CHECK (btrim(cancel_reason) <> '' AND length(cancel_reason) <= 500),
      created_by uuid REFERENCES app_user (id),
      updated_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT prescription_serial CHECK ((kind = 'controlled') = (serial_number IS NOT NULL)),
      CONSTRAINT prescription_validity CHECK (valid_until >= issue_date),
      CONSTRAINT prescription_cancellation CHECK (
        (cancelled_at IS NULL) = (cancel_reason IS NULL) AND (cancelled_at IS NOT NULL OR cancelled_by IS NULL))
    );
    COMMENT ON COLUMN prescription.serial_number IS 'The serial number of the special prescription form (controlled only, R4).';
    CREATE UNIQUE INDEX prescription_serial_key ON prescription (upper(serial_number))
      WHERE serial_number IS NOT NULL AND cancelled_at IS NULL;
    CREATE INDEX prescription_patient_idx ON prescription (patient_id, issue_date DESC);
    CREATE INDEX prescription_prescriber_idx ON prescription (prescriber_id);
    CREATE INDEX prescription_issue_date_idx ON prescription (issue_date DESC, number DESC);
    CREATE TRIGGER prescription_updated_at BEFORE UPDATE ON prescription
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
    CREATE FUNCTION prescription_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.number IS DISTINCT FROM OLD.number OR NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
        RAISE EXCEPTION 'A prescription keeps its number and branch' USING ERRCODE = 'restrict_violation';
      END IF;
      IF OLD.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'A cancelled prescription is not changed' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER prescription_fixed BEFORE UPDATE ON prescription
      FOR EACH ROW EXECUTE FUNCTION prescription_fixed();
    REVOKE DELETE ON prescription FROM pms_app;

    CREATE TABLE prescription_item (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      prescription_id uuid NOT NULL REFERENCES prescription (id),
      line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 30),
      generic_id uuid REFERENCES generic (id),
      product_id uuid REFERENCES product (id),
      dose text CHECK (btrim(dose) <> '' AND length(dose) <= 100),
      frequency text CHECK (btrim(frequency) <> '' AND length(frequency) <= 100),
      duration text CHECK (btrim(duration) <> '' AND length(duration) <= 100),
      route_id uuid REFERENCES administration_route (id),
      quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
      refills integer NOT NULL DEFAULT 0 CHECK (refills BETWEEN 0 AND 12),
      dispensed_quantity integer NOT NULL DEFAULT 0
        CHECK (dispensed_quantity >= 0 AND dispensed_quantity <= quantity * (refills + 1)),
      instructions text CHECK (btrim(instructions) <> '' AND length(instructions) <= 500),
      UNIQUE (prescription_id, line_no),
      CONSTRAINT prescription_item_medicine CHECK ((generic_id IS NULL) <> (product_id IS NULL))
    );
    COMMENT ON COLUMN prescription_item.quantity IS 'In base units, for one fill.';
    COMMENT ON COLUMN prescription_item.refills IS 'How many more fills of quantity are allowed after the first.';
    COMMENT ON COLUMN prescription_item.dispensed_quantity IS 'Base units given to date, over every fill.';
    CREATE INDEX prescription_item_generic_idx ON prescription_item (generic_id) WHERE generic_id IS NOT NULL;
    CREATE INDEX prescription_item_product_idx ON prescription_item (product_id) WHERE product_id IS NOT NULL;

    CREATE TABLE attachment (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      owner_type text NOT NULL CHECK (owner_type IN ('prescription')),
      owner_id uuid NOT NULL,
      file_name text NOT NULL CHECK (btrim(file_name) <> '' AND length(file_name) <= 200),
      media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
      byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 5242880),
      sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      content bytea NOT NULL,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT attachment_size CHECK (octet_length(content) = byte_size),
      UNIQUE (owner_type, owner_id, sha256)
    );
    COMMENT ON TABLE attachment IS 'Files kept with a record (ADR-0017). Never changed or deleted.';
    ALTER TABLE attachment ALTER COLUMN content SET STORAGE EXTERNAL;
    CREATE INDEX attachment_owner_idx ON attachment (owner_type, owner_id, created_at);
    REVOKE UPDATE, DELETE ON attachment FROM pms_app;
  `);
};

exports.down = false;
