/**
 * Price review after a cost change (#55, FR-PUR-6, Phase 1 §5.1).
 *
 * A product's prices are reviewed when a new cost arrives that no longer fits them. Setting a price settles the
 * review; so does keeping the prices, which is recorded here: one row per decision, never changed or deleted.
 * `base_unit_cost` is the cost the prices were kept against, so a later cost asks again.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE price_review (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_id uuid NOT NULL REFERENCES product (id),
      base_unit_cost numeric(14, 4) NOT NULL CHECK (base_unit_cost >= 0),
      reviewed_by uuid REFERENCES app_user (id),
      reviewed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX price_review_product_idx ON price_review (product_id, reviewed_at DESC);
    REVOKE UPDATE, DELETE ON price_review FROM pms_app;
  `);
};

exports.down = false;
