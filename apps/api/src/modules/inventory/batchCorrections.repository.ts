import type { BatchCorrection, BatchStatus, ExpiryPrecision, StockLot } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** A lot of the branch as a correction reads it: its batch, where it came from and at what cost. */
export interface CorrectableLot {
  id: string;
  branchId: string;
  unitCost: string;
  source: StockLot['source'];
  docType: string;
  docId: string;
  receivedAt: string;
  originLotId: string | null;
  batch: {
    id: string;
    productId: string;
    batchNo: string;
    expiryDate: string;
    expiryPrecision: ExpiryPrecision;
    mfgDate: string | null;
    status: BatchStatus;
  };
}

/** The lot at the branch, with its batch locked: a recall of the batch waits for the correction, or it for the recall. */
export async function findCorrectableLot(
  db: Queryable,
  branchId: string,
  lotId: string,
): Promise<CorrectableLot | undefined> {
  const rows = await sql<CorrectableLot>`
    SELECT l.id, l.branch_id AS "branchId", l.unit_cost::text AS "unitCost", l.source, l.doc_type AS "docType",
      l.doc_id AS "docId", to_json(l.received_at)#>>'{}' AS "receivedAt", l.origin_lot_id AS "originLotId",
      jsonb_build_object('id', b.id, 'productId', b.product_id, 'batchNo', b.batch_no,
        'expiryDate', b.expiry_date, 'expiryPrecision', b.expiry_precision, 'mfgDate', b.mfg_date,
        'status', b.status) AS batch
    FROM lot l JOIN batch b ON b.id = l.batch_id
    WHERE l.id = ${lotId} AND l.branch_id = ${branchId}
    FOR UPDATE OF b`.execute(db);
  return rows.rows[0];
}

/** What the lot holds now, location by location. */
export async function findLotStock(db: Queryable, lotId: string): Promise<{ locationId: string; quantity: number }[]> {
  const rows = await sql<{ locationId: string; quantity: number }>`
    SELECT location_id AS "locationId", qty_on_hand AS quantity
    FROM stock_balance WHERE lot_id = ${lotId} AND qty_on_hand > 0
    ORDER BY location_id`.execute(db);
  return rows.rows;
}

export interface NewBatchCorrection {
  id: string;
  number: string;
  branchId: string;
  fromLotId: string;
  toLotId: string;
  reason: string;
  baseQuantity: number;
  businessDate: string;
  userId: string | null;
}

export async function insertBatchCorrection(db: Queryable, correction: NewBatchCorrection): Promise<void> {
  await db
    .insertInto('batch_correction')
    .values({
      id: correction.id,
      number: correction.number,
      branch_id: correction.branchId,
      from_lot_id: correction.fromLotId,
      to_lot_id: correction.toLotId,
      reason: correction.reason,
      base_quantity: correction.baseQuantity,
      business_date: correction.businessDate,
      created_by: correction.userId,
    })
    .execute();
}

const lotJson = (alias: string, batch: string) =>
  sql.raw(`jsonb_build_object('lotId', ${alias}.id,
  'batch', jsonb_build_object('id', ${batch}.id, 'batchNo', ${batch}.batch_no, 'expiryDate', ${batch}.expiry_date,
    'expiryPrecision', ${batch}.expiry_precision))`);

/** One correction of the branch. */
export async function findBatchCorrection(
  db: Queryable,
  branchId: string,
  id: string,
): Promise<BatchCorrection | undefined> {
  const rows = await sql<BatchCorrection>`
    SELECT c.id, c.number, c.business_date::text AS "businessDate",
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      ${lotJson('fl', 'fb')} AS "from", ${lotJson('tl', 'tb')} AS "to",
      jsonb_build_object('type', tl.doc_type, 'id', tl.doc_id, 'number', CASE tl.doc_type
        WHEN 'GRN' THEN (SELECT x.number FROM goods_receipt x WHERE x.id = tl.doc_id)
        WHEN 'OPN' THEN (SELECT x.number FROM opening_stock x WHERE x.id = tl.doc_id) END) AS document,
      c.base_quantity AS "baseQuantity", c.reason,
      CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'name', u.full_name) END AS "createdBy",
      to_json(c.created_at)#>>'{}' AS "createdAt"
    FROM batch_correction c
    JOIN lot fl ON fl.id = c.from_lot_id
    JOIN batch fb ON fb.id = fl.batch_id
    JOIN lot tl ON tl.id = c.to_lot_id
    JOIN batch tb ON tb.id = tl.batch_id
    JOIN product p ON p.id = tb.product_id
    LEFT JOIN app_user u ON u.id = c.created_by
    WHERE c.id = ${id} AND c.branch_id = ${branchId}`.execute(db);
  return rows.rows[0];
}
