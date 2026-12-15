/**
 * Controlled drug register and the sign-off of controlled counts (#114, FR-RX-5, FR-RPT-7, Phase 1 §3.2 R4, §8.8;
 * ADR-0016).
 *
 * - `controlled_register_entry`: the register is the ledger, read for controlled medicines. One row per document
 *   that moved a batch of a controlled product in or out of a branch: the net of its movements of that batch. Moves
 *   between the branch's own locations (transfers, quarantine) net to nothing and are left out, so a batch's
 *   entries add up to what the branch holds of it. Never stored, so it cannot disagree with the ledger.
 * - `stock_count.controlled_signed_off_*`: a count that holds a controlled medicine is signed off by a pharmacist
 *   (rx.controlled) before it is posted, with a note that explains any difference on a controlled line (R4:
 *   counts with mandatory zero-variance sign-off). Sending the count back for a recount clears the sign-off.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE VIEW controlled_register_entry WITH (security_invoker = true) AS
      SELECT m.branch_id, b.product_id, l.batch_id, m.doc_type, m.doc_id,
             min(m.business_date) AS business_date, min(m.created_at) AS created_at,
             (array_agg(m.created_by ORDER BY m.created_at))[1] AS created_by,
             sum(m.qty_delta)::integer AS qty
      FROM stock_movement m
      JOIN lot l ON l.id = m.lot_id
      JOIN batch b ON b.id = l.batch_id
      JOIN product p ON p.id = b.product_id AND p.product_class = 'controlled'
      GROUP BY m.branch_id, b.product_id, l.batch_id, m.doc_type, m.doc_id
      HAVING sum(m.qty_delta) <> 0;
    COMMENT ON VIEW controlled_register_entry IS
      'The controlled drug register (R4): each document''s net movement of a controlled batch at a branch, from the ledger.';
    GRANT SELECT ON controlled_register_entry TO pms_app;

    ALTER TABLE stock_count
      ADD COLUMN controlled_signed_off_by uuid REFERENCES app_user (id),
      ADD COLUMN controlled_signed_off_at timestamptz,
      ADD COLUMN controlled_sign_off_note text CHECK (btrim(controlled_sign_off_note) <> ''
        AND length(controlled_sign_off_note) <= 500),
      ADD CONSTRAINT stock_count_controlled_sign_off CHECK (
        (controlled_signed_off_by IS NULL) = (controlled_signed_off_at IS NULL)
        AND (controlled_sign_off_note IS NULL OR controlled_signed_off_by IS NOT NULL)
      ),
      -- The pharmacist who signs off is not who started the count (Phase 1 §4.3).
      ADD CONSTRAINT stock_count_controlled_signed_by_someone_else CHECK (controlled_signed_off_by <> created_by);
    COMMENT ON COLUMN stock_count.controlled_signed_off_by IS
      'The pharmacist who signed off the controlled medicines of the count (R4); needed before it is posted.';
    COMMENT ON COLUMN stock_count.controlled_sign_off_note IS
      'Why a controlled line differs from the ledger; required when one does.';
  `);
};

exports.down = false;
