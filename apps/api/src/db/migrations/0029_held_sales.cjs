/**
 * Held sales (#91, FR-POS-5, Phase 1 §5.2).
 *
 * A sale being rung up can be held (parked) and recalled later at the same branch by anyone who may sell. A held
 * sale is a draft, not a document: it has no number, reserves no stock and fixes no price. Recalling it deletes it
 * and puts its lines back on the counter, where stock and prices are read again; completing it makes an ordinary
 * sale. Held sales older than `pos.held_sale_days` are listed for removal.
 *
 * - `held_sale`: the branch, who held it and when, an optional note to tell it apart ("the man in the blue cap"),
 *   and the sale's own discount, a percent or an amount. `search_text` is the note, the holder and the products,
 *   for the counter's search.
 * - `held_sale_line`: each line's unit, quantity and own discount, in counter order.
 */

const discount = (prefix) => `
      ${prefix}discount_percent numeric(5, 2) CHECK (${prefix}discount_percent > 0 AND ${prefix}discount_percent <= 100),
      ${prefix}discount_amount numeric(14, 2) CHECK (${prefix}discount_amount > 0),
      CONSTRAINT ${prefix || 'held_sale_'}one_discount CHECK (${prefix}discount_percent IS NULL OR ${prefix}discount_amount IS NULL)`;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE held_sale (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      note text NOT NULL DEFAULT '' CHECK (note = btrim(note) AND length(note) <= 80),
      held_by uuid NOT NULL REFERENCES app_user (id),
      held_at timestamptz NOT NULL DEFAULT now(),
      search_text text NOT NULL DEFAULT '',${discount('')}
    );
    COMMENT ON TABLE held_sale IS 'A sale being rung up, held to be recalled: a draft with no number that reserves no stock.';
    COMMENT ON COLUMN held_sale.note IS 'Whatever tells it apart at the counter; may be empty.';
    CREATE INDEX held_sale_branch_idx ON held_sale (branch_id, held_at DESC);

    CREATE TABLE held_sale_line (
      held_sale_id uuid NOT NULL REFERENCES held_sale (id) ON DELETE CASCADE,
      line_no integer NOT NULL CHECK (line_no >= 1),
      product_unit_id uuid NOT NULL REFERENCES product_unit (id),
      quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 100000),${discount('line_')},
      PRIMARY KEY (held_sale_id, line_no)
    );
    CREATE INDEX held_sale_line_unit_idx ON held_sale_line (product_unit_id);
  `);
};

exports.down = false;
