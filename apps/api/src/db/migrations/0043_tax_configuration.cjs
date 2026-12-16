/**
 * Tax regimes and dated rates (#129, FR-FIN-5, ADR-0013).
 *
 * - `tax_regime`: the organization's tax regime (`vat`, `turnover_tax` or `presumptive`) from a date. One regime is
 *   in force on any day: the row with the latest `effective_from` on or before it. The first row comes from setup
 *   (or, for an installation set up before this migration, from `organization.vat_registered`, which it replaces).
 * - `tax_rate`: the VAT rate, the turnover-tax rate and the withholding rate with its purchase threshold, each from
 *   a date. The settings `tax.vat_rate_percent`, `payables.withholding_rate_percent` and
 *   `payables.withholding_threshold` become the first rows and are removed. Whether withholding is used at all stays
 *   the setting `payables.withholding_enabled`.
 * - `product_tax_category`: a product's tax category (standard, exempt, zero-rated) from a date, replacing
 *   `product.tax_category`. `product_tax_category_on(product, day)` reads the one in force.
 *
 * A change is added, never edited: a document applies the rule in force on its business date and keeps the rate it
 * applied. A change scheduled for a later day may be withdrawn before it starts; nothing already in force is ever
 * removed. The first rules are dated `2000-01-01`, before any document.
 */

/** The first rules: in force from before any document. */
const TAX_RULES_START = '2000-01-01';
exports.TAX_RULES_START = TAX_RULES_START;

/** Rates seeded where no setting says otherwise (to be confirmed by the tax adviser, #23). The test reset restores them. */
const RATES = [
  { kind: 'vat', ratePercent: '15', threshold: null },
  { kind: 'turnover_tax', ratePercent: '2', threshold: null },
  { kind: 'withholding', ratePercent: '3', threshold: '20000' },
];
exports.RATES = RATES;

/** The settings the first rates are taken from, where an organization set them. */
const SETTING_KEYS = { vat: 'tax.vat_rate_percent', turnover_tax: null, withholding: 'payables.withholding_rate_percent' };

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE tax_regime (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      effective_from date NOT NULL UNIQUE,
      regime text NOT NULL CHECK (regime IN ('vat', 'turnover_tax', 'presumptive')),
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
      approval_id uuid REFERENCES approval (id),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON TABLE tax_regime IS 'The tax regime from a date; the latest row on or before a day is in force.';
    CREATE TRIGGER tax_regime_never_changed BEFORE UPDATE ON tax_regime
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE ON tax_regime FROM pms_app;

    CREATE TABLE tax_rate (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      kind text NOT NULL CHECK (kind IN ('vat', 'turnover_tax', 'withholding')),
      effective_from date NOT NULL,
      rate_percent numeric(5, 2) NOT NULL CHECK (rate_percent >= 0 AND rate_percent < 100),
      threshold numeric(16, 2) CHECK (threshold >= 0),
      reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 500),
      approval_id uuid REFERENCES approval (id),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT tax_rate_one_per_day UNIQUE (kind, effective_from),
      CONSTRAINT tax_rate_threshold CHECK ((kind = 'withholding') = (threshold IS NOT NULL))
    );
    COMMENT ON TABLE tax_rate IS 'A tax rate from a date; withholding also has the purchase threshold it applies from.';
    CREATE TRIGGER tax_rate_never_changed BEFORE UPDATE ON tax_rate
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE ON tax_rate FROM pms_app;

    -- A change is withdrawn only before it starts.
    CREATE FUNCTION refuse_started_tax_rule() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.effective_from <= current_date THEN
        RAISE EXCEPTION 'A tax rule in force is never removed; add a later one' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN OLD;
    END $$;
    CREATE TRIGGER tax_regime_started BEFORE DELETE ON tax_regime
      FOR EACH ROW EXECUTE FUNCTION refuse_started_tax_rule();
    CREATE TRIGGER tax_rate_started BEFORE DELETE ON tax_rate
      FOR EACH ROW EXECUTE FUNCTION refuse_started_tax_rule();

    INSERT INTO tax_regime (effective_from, regime, reason)
      SELECT '${TAX_RULES_START}', CASE WHEN vat_registered THEN 'vat' ELSE 'turnover_tax' END,
             'Set up before tax regimes (#129)'
        FROM organization;

    ${RATES.map((rate) => {
      const setting = (key, fallback) =>
        key ? `coalesce((SELECT (value #>> '{}')::numeric FROM setting WHERE branch_id IS NULL AND key = '${key}'), ${fallback})` : fallback;
      return `INSERT INTO tax_rate (kind, effective_from, rate_percent, threshold, reason) VALUES (
        '${rate.kind}', '${TAX_RULES_START}', ${setting(SETTING_KEYS[rate.kind], rate.ratePercent)},
        ${rate.threshold === null ? 'NULL' : setting('payables.withholding_threshold', rate.threshold)},
        'The rate in force before dated rates (#129)');`;
    }).join('\n    ')}
    DELETE FROM setting
      WHERE key IN ('tax.vat_rate_percent', 'payables.withholding_rate_percent', 'payables.withholding_threshold');

    ALTER TABLE organization DROP CONSTRAINT organization_vat_needs_tin;
    ALTER TABLE organization DROP COLUMN vat_registered;

    CREATE TABLE product_tax_category (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      product_id uuid NOT NULL REFERENCES product (id),
      effective_from date NOT NULL,
      category text NOT NULL CHECK (category IN ('standard', 'exempt', 'zero_rated')),
      reason text CHECK (btrim(reason) <> '' AND length(reason) <= 500),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT product_tax_category_one_per_day UNIQUE (product_id, effective_from)
    );
    COMMENT ON TABLE product_tax_category IS
      'A product''s tax category from a date; the latest row on or before a day is in force.';
    -- A category given twice for the same day keeps the last; one in force since an earlier day is never changed.
    CREATE FUNCTION refuse_past_tax_category() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.effective_from < current_date OR NEW.product_id <> OLD.product_id
         OR NEW.effective_from <> OLD.effective_from THEN
        RAISE EXCEPTION 'A tax category in force since an earlier day is never changed; add a later one'
          USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER product_tax_category_past BEFORE UPDATE ON product_tax_category
      FOR EACH ROW EXECUTE FUNCTION refuse_past_tax_category();
    CREATE TRIGGER product_tax_category_started BEFORE DELETE ON product_tax_category
      FOR EACH ROW EXECUTE FUNCTION refuse_started_tax_rule();

    INSERT INTO product_tax_category (product_id, effective_from, category)
      SELECT id, '${TAX_RULES_START}', tax_category FROM product;
    ALTER TABLE product DROP COLUMN tax_category;

    CREATE FUNCTION product_tax_category_on(product uuid, day date) RETURNS text
      LANGUAGE sql STABLE AS $$
        SELECT category FROM product_tax_category
         WHERE product_id = product AND effective_from <= day
         ORDER BY effective_from DESC LIMIT 1
      $$;
  `);
};

exports.down = false;
