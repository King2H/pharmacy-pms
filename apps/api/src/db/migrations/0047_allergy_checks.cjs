/**
 * The allergy check at verification (#160 Part 2, revised review CA-04 §4.1).
 *
 * - `allergy_check`: what the verifying pharmacist acknowledged, for one sale verified at the counter (single step)
 *   or one dispensing order (two steps; the sale that pays it is verified by it). Kept with the document and never
 *   changed: the status and the version (`record_at`) of the allergy record they saw, the warnings raised and,
 *   where there was a warning, the override's reason (from a short list) and note.
 * - A warning is raised only by an exact match: a current entry coded with the generic of a product on the
 *   document. `warnings` keeps each as it was (entry, generic, severity, product), so the record of the check
 *   stays as the pharmacist saw it after the patient's record changes.
 * - A check with warnings always has an override; one without has none.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE allergy_check (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      patient_id uuid NOT NULL REFERENCES patient (id),
      sale_id uuid UNIQUE REFERENCES sale (id),
      dispensing_order_id uuid UNIQUE REFERENCES dispensing_order (id),
      status text NOT NULL CHECK (status IN ('no_known', 'recorded')),
      record_at timestamptz NOT NULL,
      warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
      override_reason text CHECK (override_reason IN
        ('tolerated_before', 'prescriber_confirmed', 'entry_incorrect', 'benefit_outweighs_risk', 'other')),
      override_note text CHECK (btrim(override_note) <> '' AND length(override_note) <= 500),
      checked_by uuid NOT NULL REFERENCES app_user (id),
      checked_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT allergy_check_one_document CHECK (num_nonnulls(sale_id, dispensing_order_id) = 1),
      CONSTRAINT allergy_check_override CHECK (
        (override_reason IS NULL) = (override_note IS NULL)
        AND (override_reason IS NOT NULL) = (jsonb_array_length(warnings) > 0))
    );
    COMMENT ON COLUMN allergy_check.record_at IS 'The version of the allergy record the pharmacist acknowledged.';
    COMMENT ON COLUMN allergy_check.warnings IS 'Exact generic matches raised, as they were: [{allergyId, genericId, innName, severity, productId, brandName}].';
    CREATE INDEX allergy_check_override_idx ON allergy_check (branch_id, checked_at) WHERE override_reason IS NOT NULL;
    REVOKE UPDATE, DELETE ON allergy_check FROM pms_app;
  `);
};

exports.down = false;
