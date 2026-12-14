/**
 * Business day close and lock (#94, FR-FIN-2, Phase 1 §5.6 and §8.5, ADR-0016).
 *
 * - `day_close`: a manager closes a branch's business day once every shift of that day, and of the days before it,
 *   is closed. Its summary (sales, voids, returns and refunds by payment method, the mobile and bank references, the
 *   shifts' cash) is read from the documents of that date each time, never stored: once the day is locked they
 *   cannot change.
 * - The lock: no document is posted with a business date on or before the branch's latest closed day. The API dates
 *   what comes later on the next open day; these triggers are the last guard, whatever writes. A row that keeps its
 *   date (a draft posted later, a payment voided) is checked only when its date is set.
 */

/** Every table whose rows are posted with a business date, and that date's column. */
const DATED = [
  ['stock_movement', 'business_date'],
  ['sale', 'business_date'],
  ['sale_void', 'business_date'],
  ['sale_return', 'business_date'],
  ['shift', 'business_date'],
  ['disposal', 'business_date'],
  ['opening_stock', 'business_date'],
  ['stock_adjustment', 'business_date'],
  ['supplier_return', 'business_date'],
  ['expiry_quarantine', 'business_date'],
  ['goods_receipt', 'posted_date'],
  ['stock_count', 'posted_date'],
  ['stock_transfer', 'posted_date'],
  ['supplier_payment', 'payment_date'],
  ['supplier_credit_note', 'note_date'],
];

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE day_close (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      business_date date NOT NULL,
      note text CHECK (btrim(note) <> '' AND length(note) <= 500),
      closed_by uuid NOT NULL REFERENCES app_user (id),
      closed_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (branch_id, business_date)
    );
    COMMENT ON TABLE day_close IS 'Closed business days. Every date up to a branch''s latest one is locked.';
    CREATE TRIGGER day_close_never_changed BEFORE UPDATE OR DELETE ON day_close
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON day_close FROM pms_app;

    CREATE FUNCTION day_close_in_order() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM day_close
                 WHERE branch_id = NEW.branch_id AND business_date >= NEW.business_date AND id <> NEW.id) THEN
        RAISE EXCEPTION 'Business day % is already closed', NEW.business_date
          USING ERRCODE = 'check_violation', CONSTRAINT = 'day_closed';
      END IF;
      IF EXISTS (SELECT 1 FROM shift
                 WHERE branch_id = NEW.branch_id AND business_date <= NEW.business_date AND status = 'open') THEN
        RAISE EXCEPTION 'Business day %: a shift is still open', NEW.business_date
          USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER day_close_in_order AFTER INSERT ON day_close
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION day_close_in_order();

    CREATE FUNCTION refuse_closed_day() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      dated date := (to_jsonb(NEW) ->> TG_ARGV[0])::date;
      closed date;
    BEGIN
      IF dated IS NULL
        OR (TG_OP = 'UPDATE' AND dated IS NOT DISTINCT FROM (to_jsonb(OLD) ->> TG_ARGV[0])::date) THEN
        RETURN NEW;
      END IF;
      SELECT max(business_date) INTO closed FROM day_close WHERE branch_id = NEW.branch_id;
      IF dated <= closed THEN
        RAISE EXCEPTION '%: business day % of the branch is closed', TG_TABLE_NAME, dated
          USING ERRCODE = 'check_violation', CONSTRAINT = 'day_closed';
      END IF;
      RETURN NEW;
    END $$;
    ${DATED.map(
      ([table, column]) => `CREATE TRIGGER ${table}_day_open BEFORE INSERT OR UPDATE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION refuse_closed_day('${column}');`,
    ).join('\n    ')}
  `);
};

exports.down = false;
