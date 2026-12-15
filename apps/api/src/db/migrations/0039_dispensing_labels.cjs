/**
 * Dispensing labels (#115, FR-RX-6, Phase 1 §5.3).
 *
 * A label is printed for each prescription item a sale or a dispensing order gives: the patient, the medicine, its
 * directions in Amharic and English, the date, the pharmacy and the pharmacist. The labels themselves are read from
 * the documents and stored nowhere; only their printing is recorded.
 *
 * - `dispensing_label_print`: each time labels of a dispensing were printed, with the lines printed. A dispensing
 *   order and the sale its payment completed are one dispensing: their prints are counted together, from 1. The
 *   first print is the original; any later one is a reprint, and is audited.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE dispensing_label_print (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      sale_id uuid REFERENCES sale (id),
      dispensing_order_id uuid REFERENCES dispensing_order (id),
      print_no integer NOT NULL CHECK (print_no >= 1),
      line_nos integer[] NOT NULL CHECK (cardinality(line_nos) >= 1),
      printed_by uuid NOT NULL REFERENCES app_user (id),
      printed_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT dispensing_label_print_one_document CHECK (num_nonnulls(sale_id, dispensing_order_id) = 1)
    );
    COMMENT ON TABLE dispensing_label_print IS 'Each print of the dispensing labels of a sale or a dispensing order.';
    COMMENT ON COLUMN dispensing_label_print.print_no IS
      'Counted from 1 per dispensing (an order and its sale together): 1 is the original, any later print a reprint.';
    COMMENT ON COLUMN dispensing_label_print.line_nos IS 'The lines of the document whose labels were printed.';
    CREATE INDEX dispensing_label_print_sale ON dispensing_label_print (sale_id) WHERE sale_id IS NOT NULL;
    CREATE INDEX dispensing_label_print_order ON dispensing_label_print (dispensing_order_id)
      WHERE dispensing_order_id IS NOT NULL;

    CREATE TRIGGER dispensing_label_print_never_changed BEFORE UPDATE OR DELETE ON dispensing_label_print
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON dispensing_label_print FROM pms_app;
  `);
};

exports.down = false;
