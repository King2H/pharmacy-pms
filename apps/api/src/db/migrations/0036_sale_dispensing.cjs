/**
 * Dispensing at the sale (#112, FR-RX-4, Phase 1 §3.2 R3–R4, §5.3; ADR-0007 point 2).
 *
 * - `sale.prescription_id`: the prescription a sale dispenses, and with it the patient. A sale dispenses one
 *   prescription at most.
 * - `sale.verified_by`: the pharmacist who verified the prescription and what was given against it: the seller,
 *   when their qualification allows it, or a second user who typed their credentials at the counter
 *   (`verification_approval_id`, the approval that records it). A sale that dispenses a prescription is always
 *   verified, and only such a sale is.
 * - `sale_line.prescription_item_id`: the item a line dispenses, always one of the sale's prescription. The item's
 *   `dispensed_quantity` is raised by the line's base quantity in the sale's transaction, and lowered again by a
 *   void (#92). A return does not give it back: what was dispensed was given.
 */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE sale
      ADD COLUMN prescription_id uuid REFERENCES prescription (id),
      ADD COLUMN verified_by uuid REFERENCES app_user (id),
      ADD COLUMN verification_approval_id uuid REFERENCES approval (id),
      ADD CONSTRAINT sale_verified CHECK ((prescription_id IS NULL) = (verified_by IS NULL)),
      ADD CONSTRAINT sale_verification_approval CHECK (verification_approval_id IS NULL OR verified_by IS NOT NULL);
    COMMENT ON COLUMN sale.prescription_id IS 'The prescription the sale dispenses (#112), if any.';
    COMMENT ON COLUMN sale.verified_by IS 'The pharmacist who verified the dispensing: the seller or a second user.';
    COMMENT ON COLUMN sale.verification_approval_id IS 'The approval of a second user who verified it, if not the seller.';
    CREATE INDEX sale_prescription_idx ON sale (prescription_id) WHERE prescription_id IS NOT NULL;

    ALTER TABLE sale_line ADD COLUMN prescription_item_id uuid REFERENCES prescription_item (id);
    COMMENT ON COLUMN sale_line.prescription_item_id IS 'The prescription item the line dispenses (#112), if any.';
    CREATE INDEX sale_line_prescription_item_idx ON sale_line (prescription_item_id)
      WHERE prescription_item_id IS NOT NULL;

    CREATE FUNCTION sale_dispenses_its_prescription() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM sale_line l JOIN prescription_item i ON i.id = l.prescription_item_id
        WHERE l.sale_id = NEW.id AND i.prescription_id IS DISTINCT FROM NEW.prescription_id
      ) THEN
        RAISE EXCEPTION 'A line of sale % dispenses an item of another prescription', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.prescription_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sale_line WHERE sale_id = NEW.id AND prescription_item_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Sale % names a prescription but dispenses nothing from it', NEW.number
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER sale_dispenses_its_prescription AFTER INSERT ON sale
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sale_dispenses_its_prescription();
  `);
};

exports.down = false;
