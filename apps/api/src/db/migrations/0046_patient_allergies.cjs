/**
 * Structured allergy records (#160 Part 1, revised review CA-04 §4.1).
 *
 * - `patient.allergy_status`: *not recorded*, *no known allergies* (confirmed by a user on a date) or *recorded*
 *   (the patient has entries). An empty free-text field could not tell "not asked" from "none", so every existing
 *   patient starts as *not recorded*: their allergies are asked again at the counter.
 *   `allergy_status_at`/`_by`: when and by whom the allergy record last changed (empty while not recorded). It is
 *   also the record's version: a pharmacist acknowledges the record they saw (Part 2).
 * - `patient.allergies`, the free text from before, is kept as earlier notes: shown, never matched, only cleared.
 * - `patient_allergy`: one entry. The substance is a generic of the catalogue (coded, the only kind that can ever be
 *   checked) or free text (uncoded, never string-matched). An entry is never changed or deleted; one made in error is
 *   removed with a reason, and stays on file.
 * - The status and the entries agree at commit: *recorded* exactly when the patient has an entry not removed.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE patient
      ADD COLUMN allergy_status text NOT NULL DEFAULT 'not_recorded'
        CHECK (allergy_status IN ('not_recorded', 'no_known', 'recorded')),
      ADD COLUMN allergy_status_at timestamptz,
      ADD COLUMN allergy_status_by uuid REFERENCES app_user (id),
      ADD CONSTRAINT patient_allergy_status_confirmed CHECK (
        (allergy_status = 'not_recorded') = (allergy_status_at IS NULL)
        AND (allergy_status_at IS NULL) = (allergy_status_by IS NULL));
    COMMENT ON COLUMN patient.allergies IS
      'Free text from before structured allergy records (#160): shown as earlier notes, never matched; only cleared.';
    COMMENT ON COLUMN patient.allergy_status_at IS 'When the allergy record last changed: its version.';

    CREATE TABLE patient_allergy (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      patient_id uuid NOT NULL REFERENCES patient (id),
      generic_id uuid REFERENCES generic (id),
      substance_text text CHECK (btrim(substance_text) <> '' AND length(substance_text) <= 200),
      reaction_type text NOT NULL CHECK (reaction_type IN ('allergy', 'intolerance', 'other_reaction', 'unknown')),
      reaction text CHECK (btrim(reaction) <> '' AND length(reaction) <= 500),
      severity text NOT NULL CHECK (severity IN ('mild', 'moderate', 'severe', 'unknown')),
      source text NOT NULL CHECK (source IN ('patient_reported', 'clinician_documented')),
      recorded_by uuid NOT NULL REFERENCES app_user (id),
      recorded_at timestamptz NOT NULL DEFAULT now(),
      removed_by uuid REFERENCES app_user (id),
      removed_at timestamptz,
      removed_reason text CHECK (btrim(removed_reason) <> '' AND length(removed_reason) <= 500),
      CONSTRAINT patient_allergy_substance CHECK ((generic_id IS NULL) <> (substance_text IS NULL)),
      CONSTRAINT patient_allergy_removed CHECK (
        (removed_at IS NULL) = (removed_by IS NULL) AND (removed_at IS NULL) = (removed_reason IS NULL))
    );
    COMMENT ON COLUMN patient_allergy.generic_id IS 'Coded: the generic the patient reacts to. Only coded entries are checked.';
    COMMENT ON COLUMN patient_allergy.substance_text IS 'Uncoded: what the patient said, as written. Never matched.';
    CREATE INDEX patient_allergy_patient_idx ON patient_allergy (patient_id) WHERE removed_at IS NULL;
    CREATE UNIQUE INDEX patient_allergy_generic_key ON patient_allergy (patient_id, generic_id)
      WHERE removed_at IS NULL AND generic_id IS NOT NULL;
    REVOKE DELETE ON patient_allergy FROM pms_app;

    -- An entry is kept as recorded; the only change is its removal, once.
    CREATE FUNCTION patient_allergy_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.removed_at IS NOT NULL
        OR (to_jsonb(NEW) - 'removed_by' - 'removed_at' - 'removed_reason')
           IS DISTINCT FROM (to_jsonb(OLD) - 'removed_by' - 'removed_at' - 'removed_reason') THEN
        RAISE EXCEPTION 'An allergy entry is not changed; remove it and record a new one'
          USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER patient_allergy_fixed BEFORE UPDATE ON patient_allergy
      FOR EACH ROW EXECUTE FUNCTION patient_allergy_fixed();

    -- At commit, a patient is *recorded* exactly when they have an entry not removed.
    CREATE FUNCTION patient_allergy_status_agrees() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      target uuid;
      status text;
      has_entries boolean;
    BEGIN
      -- A record's fields are looked up when used, so each table reads its own.
      IF TG_TABLE_NAME = 'patient' THEN target := NEW.id; ELSE target := NEW.patient_id; END IF;
      SELECT p.allergy_status INTO status FROM patient p WHERE p.id = target;
      SELECT EXISTS (SELECT 1 FROM patient_allergy a WHERE a.patient_id = target AND a.removed_at IS NULL)
        INTO has_entries;
      IF (status = 'recorded') IS DISTINCT FROM has_entries THEN
        RAISE EXCEPTION 'A patient''s allergy status must agree with their entries'
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER patient_allergy_status_agrees AFTER INSERT OR UPDATE ON patient_allergy
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION patient_allergy_status_agrees();
    CREATE CONSTRAINT TRIGGER patient_allergy_status_agrees AFTER UPDATE OF allergy_status ON patient
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION patient_allergy_status_agrees();

    -- The record as the API shows it (AllergyRecordSchema), read by patients and prescriptions alike.
    CREATE FUNCTION patient_allergy_record(target uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object(
        'status', p.allergy_status,
        'changedAt', to_char(p.allergy_status_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'changedBy', CASE WHEN cu.id IS NULL THEN NULL ELSE jsonb_build_object('id', cu.id, 'name', cu.full_name) END,
        'entries', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
              'id', a.id,
              'generic', CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_build_object('id', g.id, 'innName', g.inn_name) END,
              'substance', a.substance_text,
              'reactionType', a.reaction_type,
              'reaction', a.reaction,
              'severity', a.severity,
              'source', a.source,
              'recordedBy', jsonb_build_object('id', ru.id, 'name', ru.full_name),
              'recordedAt', to_char(a.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
            ORDER BY a.recorded_at, a.id)
          FROM patient_allergy a
          LEFT JOIN generic g ON g.id = a.generic_id
          JOIN app_user ru ON ru.id = a.recorded_by
          WHERE a.patient_id = p.id AND a.removed_at IS NULL), '[]'::jsonb))
      FROM patient p
      LEFT JOIN app_user cu ON cu.id = p.allergy_status_by
      WHERE p.id = target
    $$;
  `);
};

exports.down = false;
