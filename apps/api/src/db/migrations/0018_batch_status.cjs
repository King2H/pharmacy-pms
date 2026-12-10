/**
 * Batch block, unblock and recall (#64, FR-BAT-3, FR-BAT-5, Phase 1 §5.5 and §8.4).
 *
 * `batch.status` says whether a batch may be sold; `batch_block` keeps every change of it, with its reason, reference
 * and user. A recall (`batch_recall`, numbered RCL) names a product's batches, recalls them all at once and moves the
 * branch's stock of them to Quarantine with RCL movements. History and recalls never change or go away.
 */

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE batch_recall (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      number text NOT NULL UNIQUE,
      branch_id uuid NOT NULL REFERENCES branch (id),
      product_id uuid NOT NULL REFERENCES product (id),
      reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 100),
      reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    COMMENT ON COLUMN batch_recall.reference IS 'The authority''s or manufacturer''s recall reference.';
    CREATE INDEX batch_recall_created_idx ON batch_recall (created_at DESC);
    CREATE TRIGGER batch_recall_never_changes BEFORE UPDATE OR DELETE ON batch_recall
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON batch_recall FROM pms_app;

    CREATE TABLE batch_recall_batch (
      batch_recall_id uuid NOT NULL REFERENCES batch_recall (id),
      batch_id uuid NOT NULL REFERENCES batch (id),
      PRIMARY KEY (batch_recall_id, batch_id)
    );
    CREATE INDEX batch_recall_batch_batch_idx ON batch_recall_batch (batch_id);
    CREATE TRIGGER batch_recall_batch_never_changes BEFORE UPDATE OR DELETE ON batch_recall_batch
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON batch_recall_batch FROM pms_app;

    CREATE TABLE batch_block (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      batch_id uuid NOT NULL REFERENCES batch (id),
      branch_id uuid NOT NULL REFERENCES branch (id),
      action text NOT NULL CHECK (action IN ('block', 'unblock', 'recall')),
      reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
      reference text CHECK (length(reference) BETWEEN 1 AND 100),
      batch_recall_id uuid REFERENCES batch_recall (id),
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT batch_block_recall CHECK ((action = 'recall') = (batch_recall_id IS NOT NULL))
    );
    COMMENT ON TABLE batch_block IS 'Every change of a batch''s status, oldest first: the batch''s history.';
    CREATE INDEX batch_block_batch_idx ON batch_block (batch_id, created_at);
    CREATE TRIGGER batch_block_never_changes BEFORE UPDATE OR DELETE ON batch_block
      FOR EACH ROW EXECUTE FUNCTION refuse_ledger_change();
    REVOKE UPDATE, DELETE ON batch_block FROM pms_app;

    -- A recalled batch stays recalled: a recall is the end of a batch's life at the pharmacy.
    CREATE FUNCTION batch_recall_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.status = 'recalled' AND NEW.status <> 'recalled' THEN
        RAISE EXCEPTION 'A recalled batch stays recalled' USING ERRCODE = 'restrict_violation';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER batch_recall_is_final BEFORE UPDATE OF status ON batch
      FOR EACH ROW EXECUTE FUNCTION batch_recall_is_final();
  `);
};

exports.down = false;
